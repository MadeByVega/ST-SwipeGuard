// 手下留情 (ST-SwipeGuard) - UI 部分
// 导出:
//   mountSettings(mode, onChange)  同步, 把设置块插入酒馆扩展设置末尾, 返回根元素或 null
//   confirmSwipe()                 异步, 询问是否重抽, 仅在用户明确点"重抽"时返回 true
// 只依赖酒馆全局 SillyTavern.getContext() 与浏览器 DOM, 无额外依赖。

const ROOT_ID = 'swipe_guard_settings';
const SELECT_ID = 'swipe_guard_mode';
const HINT_ID = 'swipe_guard_mode_hint';

const MODES = Object.freeze({
    confirm: { label: '询问（默认）', hint: '每次新重抽前弹窗确认，默认取消。' },
    block: { label: '完全禁止', hint: '直接拦截新的重抽，不会弹窗。' },
    off: { label: '关闭', hint: '不拦截，和原生行为一致。' },
});

const DEFAULT_MODE = 'confirm';

let dialogOpen = false;

function normalizeMode(mode) {
    return Object.prototype.hasOwnProperty.call(MODES, mode) ? mode : DEFAULT_MODE;
}

function getContextSafe() {
    try {
        const st = globalThis.SillyTavern;
        return st && typeof st.getContext === 'function' ? st.getContext() : null;
    } catch {
        return null;
    }
}

function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
        if (key === 'className') node.className = value;
        else if (key === 'text') node.textContent = value;
        else node.setAttribute(key, value);
    }
    for (const child of children) node.append(child);
    return node;
}

function buildSettings(mode) {
    const select = el('select', { id: SELECT_ID, className: 'text_pole' });
    for (const [value, { label }] of Object.entries(MODES)) {
        const option = el('option', { value, text: label });
        if (value === mode) option.selected = true;
        select.append(option);
    }

    const hint = el('small', { id: HINT_ID, text: MODES[mode].hint });

    // 使用酒馆原生 inline-drawer 结构和类名, 展开/收起由酒馆自带的全局处理器负责, 颜色跟随当前主题。
    return el('div', { id: ROOT_ID, className: 'swipe-guard-settings' }, [
        el('div', { className: 'inline-drawer' }, [
            el('div', { className: 'inline-drawer-toggle inline-drawer-header' }, [
                el('b', { text: '手下留情' }),
                el('div', { className: 'inline-drawer-icon fa-solid fa-circle-chevron-down down' }),
            ]),
            el('div', { className: 'inline-drawer-content' }, [
                el('label', { for: SELECT_ID, text: '重抽保护' }),
                select,
                hint,
            ]),
        ]),
    ]);
}

/**
 * 同步挂载设置界面。重复调用会替换旧的设置块, 不会重复插入。
 * @param {'confirm'|'block'|'off'} mode 当前模式, 非法值按 confirm 处理
 * @param {(mode: 'confirm'|'block'|'off') => void} [onChange] 用户切换模式时回调
 * @returns {HTMLElement|null} 设置块根元素; 找不到扩展设置容器时返回 null
 */
export function mountSettings(mode, onChange) {
    if (typeof document === 'undefined') return null;

    const container = document.getElementById('extensions_settings2')
        || document.getElementById('extensions_settings');
    if (!container) {
        console.warn('[SwipeGuard] 找不到扩展设置容器, 设置界面未挂载');
        return null;
    }

    document.getElementById(ROOT_ID)?.remove();

    const root = buildSettings(normalizeMode(mode));
    container.append(root);

    const select = root.querySelector(`#${SELECT_ID}`);
    const hint = root.querySelector(`#${HINT_ID}`);
    select.addEventListener('change', () => {
        const next = normalizeMode(select.value);
        select.value = next;
        hint.textContent = MODES[next].hint;
        if (typeof onChange !== 'function') return;
        try {
            onChange(next);
        } catch (error) {
            console.error('[SwipeGuard] onChange 出错', error);
        }
    });

    return root;
}

const DIALOG_TITLE = '确定要重 Roll 吗？';
const DIALOG_TEXT = '将为这条回复重新生成一个新版本。不确定就点"取消"。';

/**
 * 弹出确认框询问是否重抽。
 * 取消优先: 回车默认取消; Esc、点"取消"、关闭弹窗、出错、已有弹窗未关闭时都返回 false。
 * @returns {Promise<boolean>} 仅当用户明确点"重抽"时为 true
 */
export async function confirmSwipe() {
    if (dialogOpen) return false;
    dialogOpen = true;
    try {
        const ctx = getContextSafe();
        const { callGenericPopup, POPUP_TYPE, POPUP_RESULT } = ctx || {};

        if (typeof callGenericPopup === 'function' && POPUP_TYPE && POPUP_RESULT) {
            const content = '<h3><i class="fa-solid fa-triangle-exclamation"></i> '
                + DIALOG_TITLE + '</h3><div>' + DIALOG_TEXT + '</div>';
            const result = await callGenericPopup(content, POPUP_TYPE.CONFIRM, '', {
                okButton: '重抽',
                cancelButton: '取消',
                defaultResult: POPUP_RESULT.NEGATIVE,
                allowEscapeClose: true,
            });
            return result === POPUP_RESULT.AFFIRMATIVE;
        }

        // 酒馆弹窗不可用时退回浏览器原生确认框。
        if (typeof globalThis.confirm === 'function') {
            return globalThis.confirm(DIALOG_TITLE + '\n\n' + DIALOG_TEXT) === true;
        }
        return false;
    } catch (error) {
        console.error('[SwipeGuard] 确认框出错, 按取消处理', error);
        return false;
    } finally {
        dialogOpen = false;
    }
}
