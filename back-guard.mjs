// 返回手势防误退出。
// 做法: 在用户点按过页面后, 用同一网址追加一条带标记的历史记录。侧滑返回先退到这条记录下面,
// 插件提示一次; 2 秒内再返回就让浏览器正常离开, 超时后等下一次用户点按再重新布置。
// 只在有用户激活时追加记录: Chromium 会跳过无用户激活时添加的历史记录, 那样不仅保护无效还可能多退一步。
// 任何时候最多一条标记记录, popstate 里从不追加记录, 所以不会无限劫持返回键。

export const BACK_MARK = '__stSwipeGuardBack';
export const EXIT_WINDOW_MS = 2000;
const IGNORE_POP_MS = 1000;

export function isGuardState(state) {
    return !!state && typeof state === 'object' && state[BACK_MARK] === true;
}

function plainObject(value) {
    return !!value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
}

/**
 * @param {object} deps
 * @param {History} deps.history
 * @param {{ href: string }} deps.location
 * @param {{ isActive: boolean } | undefined} deps.userActivation  navigator.userActivation
 * @param {() => boolean} deps.closeTopLayer  关闭最上层菜单或弹窗, 关闭了返回 true
 * @param {(message: string) => void} deps.notify  轻提示
 * @param {(status: 'off'|'waiting'|'armed'|'leaving') => void} [deps.onStatus]
 */
export function createBackGuard({ history, location, userActivation, closeTopLayer, notify,
    onStatus = () => {}, windowMs = EXIT_WINDOW_MS, timers = globalThis }) {
    let enabled = false;
    let armed = false;
    let leaveTimer = null;
    let ignorePops = 0;
    let ignoreTimer = null;

    function report() {
        onStatus(!enabled ? 'off' : leaveTimer ? 'leaving' : armed ? 'armed' : 'waiting');
    }

    function activated(event) {
        if (event && event.isTrusted === false) return false;
        if (userActivation && typeof userActivation.isActive === 'boolean') return userActivation.isActive;
        return event?.isTrusted === true;
    }

    // 退回到标记记录下面, 并吞掉这次返回产生的 popstate。
    function stepOffGuard() {
        ignorePops++;
        timers.clearTimeout(ignoreTimer);
        ignoreTimer = timers.setTimeout(() => { ignorePops = 0; ignoreTimer = null; }, IGNORE_POP_MS);
        history.back();
    }

    function arm(event) {
        if (!enabled || armed || leaveTimer || !activated(event)) return false;
        const base = history.state;
        // 宿主若用了非对象的历史状态, 不去改写它。
        if (base !== null && base !== undefined && !plainObject(base)) return false;
        try {
            history.pushState({ ...(base || {}), [BACK_MARK]: true }, '', location.href);
        } catch (error) {
            console.error('[SwipeGuard] 无法布置返回保护', error);
            return false;
        }
        armed = true;
        report();
        return true;
    }

    function onPopState() {
        if (ignorePops > 0) {
            ignorePops--;
            if (ignorePops === 0) { timers.clearTimeout(ignoreTimer); ignoreTimer = null; }
            return;
        }
        if (isGuardState(history.state)) {
            // 前进或从宿主记录退回到了标记记录上。
            armed = true;
            if (!enabled) { armed = false; stepOffGuard(); }
            report();
            return;
        }
        if (!armed) return; // 不是从标记记录离开的, 交给宿主和浏览器。
        armed = false;
        if (!enabled) return report();
        let closed = false;
        try { closed = closeTopLayer() === true; } catch (error) {
            console.error('[SwipeGuard] 关闭菜单或弹窗失败', error);
        }
        if (!closed) {
            leaveTimer = timers.setTimeout(() => {
                leaveTimer = null;
                // 若用户刚点过页面, 立即重新布置; 否则等下一次点按。
                if (!arm(null)) report();
            }, windowMs);
            try { notify('再返回一次将离开酒馆'); } catch (error) {
                console.error('[SwipeGuard] 提示失败', error);
            }
        }
        report();
    }

    /** 开关。开启时若带有用户激活(例如勾选框的点击)就立即布置。 */
    function setEnabled(on, event = null) {
        enabled = !!on;
        if (enabled) {
            if (isGuardState(history.state)) armed = true; // 刷新后仍停在标记记录上
            else arm(event);
        } else {
            timers.clearTimeout(leaveTimer);
            leaveTimer = null;
            if (isGuardState(history.state)) stepOffGuard();
            armed = false;
        }
        report();
    }

    return {
        setEnabled,
        onActivation: event => { arm(event); },
        onPopState,
        get status() { return !enabled ? 'off' : leaveTimer ? 'leaving' : armed ? 'armed' : 'waiting'; },
    };
}

function visible(el) {
    if (!el || !el.isConnected) return false;
    if (typeof el.getClientRects === 'function' && el.getClientRects().length === 0) return false;
    const style = globalThis.getComputedStyle?.(el);
    return !style || (style.visibility !== 'hidden' && style.display !== 'none');
}

/** 关闭酒馆最上层的弹窗、菜单或抽屉面板。都没有时返回 false。 */
export function createLayerCloser(doc = globalThis.document) {
    return function closeTopLayer() {
        const dialog = [...doc.querySelectorAll('dialog[open]')].filter(visible).at(-1);
        if (dialog) {
            const button = [...dialog.querySelectorAll('.popup-button-cancel, .popup-button-close')].find(visible);
            if (button) button.click();
            else if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close?.();
            return true;
        }
        const legacy = doc.getElementById('shadow_popup');
        const legacyCancel = doc.getElementById('dialogue_popup_cancel');
        if (visible(legacy) && visible(legacyCancel)) { legacyCancel.click(); return true; }
        for (const id of ['options', 'extensionsMenu']) {
            const menu = doc.getElementById(id);
            if (!visible(menu)) continue;
            const $ = globalThis.jQuery;
            if ($) $(menu).hide(); else menu.style.display = 'none';
            return true;
        }
        const drawer = [...doc.querySelectorAll('.drawer-content.openDrawer:not(.pinnedOpen)')].filter(visible).at(-1);
        const toggle = drawer?.closest('.drawer')?.querySelector(':scope > .drawer-toggle');
        if (toggle) { toggle.click(); return true; }
        return false;
    };
}
