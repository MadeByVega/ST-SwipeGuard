// 手下留情 (ST-SwipeGuard) - UI 部分
// 导出:
//   mountSettings(settings, handlers)  同步, 把设置块插入酒馆扩展设置末尾, 返回状态更新接口或 null
//   confirmSwipe()                     异步, 询问是否重抽, 仅在用户明确点"重抽"时返回 true
//   showToast(message, options)        轻提示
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

const BACK_ID = 'swipe_guard_back';
const DRAFTS_ID = 'swipe_guard_drafts';
const BACK_STATUS_ID = 'swipe_guard_back_status';
const DRAFTS_STATUS_ID = 'swipe_guard_drafts_status';
const KEYBOARD_ID = 'swipe_guard_keyboard';
const KEYBOARD_RESET_ID = 'swipe_guard_keyboard_reset';
const KEYBOARD_STATUS_ID = 'swipe_guard_keyboard_status';

const BACK_HINT = '手指从屏幕边缘侧滑返回时先轻提示一次，2 秒内再返回一次才离开酒馆。'
    + '打开着的菜单或弹窗会先被关闭。回到手机主页的手势拦不住。';
const DRAFTS_HINT = '打字内容自动存在这台设备的浏览器里，刷新或重开后恢复，发送后自动清掉。'
    + '草稿以明文保存，不上传，不写入酒馆设置；关闭此项会删除本机已存的草稿。';

const BACK_STATUS = {
    off: '状态：已关闭',
    waiting: '状态：点一下页面任意位置后生效',
    armed: '状态：已生效',
    leaving: '状态：再返回一次将离开酒馆',
};

function draftStatusText({ kind, error }) {
    switch (kind) {
        case 'off': return '状态：已关闭';
        case 'on': return '状态：已开启';
        case 'saved': return '状态：已保存到本机';
        case 'cleared': return '状态：草稿已清除';
        case 'restored': return '状态：已恢复上次草稿';
        case 'unscoped': return '状态：未能确认当前用户或聊天，这段输入没有保存';
        case 'error': return '状态：草稿保存失败，内容可能没存上（' + (error?.message || String(error)) + '）';
        default: return '';
    }
}

function checkbox(id, label, checked) {
    const input = el('input', { type: 'checkbox', id });
    input.checked = checked;
    return el('label', { className: 'checkbox_label', for: id }, [input, el('span', { text: label })]);
}

function buildSettings({ mode, backGuard, drafts, keyboard }) {
    const select = el('select', { id: SELECT_ID, className: 'text_pole' });
    for (const [value, { label }] of Object.entries(MODES)) {
        const option = el('option', { value, text: label });
        if (value === mode) option.selected = true;
        select.append(option);
    }

    const hint = el('small', { id: HINT_ID, text: MODES[mode].hint });
    const status = id => el('small', { id, className: 'swipe-guard-status', role: 'status', 'aria-live': 'polite' });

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
                el('hr', { className: 'sysHR' }),
                checkbox(BACK_ID, '防误退出（侧滑返回）', backGuard),
                el('small', { text: BACK_HINT }),
                status(BACK_STATUS_ID),
                el('hr', { className: 'sysHR' }),
                checkbox(DRAFTS_ID, '输入草稿保护', drafts),
                el('small', { text: DRAFTS_HINT }),
                status(DRAFTS_STATUS_ID),
                el('hr', { className: 'sysHR' }),
                checkbox(KEYBOARD_ID, '键盘挡住时上移输入栏', keyboard),
                el('small', { text: '只在测到输入框被键盘挡住时移动，平时不动。' }),
                el('button', { id: KEYBOARD_RESET_ID, className: 'menu_button', type: 'button', text: '复位输入栏',
                    // 原生 .menu_button 是 width:min-content, 中文会逐字竖排; 仅此按钮改为横排、宽度随内容。
                    style: 'width: fit-content; max-width: 100%; white-space: nowrap; word-break: keep-all; padding: 3px 10px;' }),
                el('small', { id: KEYBOARD_STATUS_ID, className: 'swipe-guard-status', role: 'status', 'aria-live': 'polite', text: '输入栏不见或位置不对时点这里。' }),
            ]),
        ]),
    ]);
}

function safeCall(fn, ...args) {
    if (typeof fn !== 'function') return;
    try {
        fn(...args);
    } catch (error) {
        console.error('[SwipeGuard] 设置回调出错', error);
    }
}

/**
 * 同步挂载设置界面。重复调用会替换旧的设置块, 不会重复插入。
 * @param {{ mode: string, backGuard: boolean, drafts: boolean, keyboard: boolean }} settings 非法模式按 confirm 处理
 * @param {{ onMode?: Function, onBackGuard?: Function, onDrafts?: Function, onKeyboard?: Function, onKeyboardReset?: Function }} [handlers]
 *        onBackGuard / onDrafts 收到 (checked, event)
 * @returns {{ root: HTMLElement, setBackStatus: Function, setDraftStatus: Function } | null}
 */
export function mountSettings(settings, handlers = {}) {
    if (typeof document === 'undefined') return null;

    const container = document.getElementById('extensions_settings2')
        || document.getElementById('extensions_settings');
    if (!container) {
        console.warn('[SwipeGuard] 找不到扩展设置容器, 设置界面未挂载');
        return null;
    }

    document.getElementById(ROOT_ID)?.remove();

    const root = buildSettings({
        mode: normalizeMode(settings?.mode),
        backGuard: settings?.backGuard !== false,
        drafts: settings?.drafts !== false,
        keyboard: settings?.keyboard !== false,
    });
    container.append(root);

    const select = root.querySelector(`#${SELECT_ID}`);
    const hint = root.querySelector(`#${HINT_ID}`);
    select.addEventListener('change', () => {
        const next = normalizeMode(select.value);
        select.value = next;
        hint.textContent = MODES[next].hint;
        safeCall(handlers.onMode, next);
    });
    const back = root.querySelector(`#${BACK_ID}`);
    back.addEventListener('change', event => safeCall(handlers.onBackGuard, back.checked, event));
    const drafts = root.querySelector(`#${DRAFTS_ID}`);
    drafts.addEventListener('change', event => safeCall(handlers.onDrafts, drafts.checked, event));
    const keyboard = root.querySelector(`#${KEYBOARD_ID}`);
    keyboard.addEventListener('change', event => safeCall(handlers.onKeyboard, keyboard.checked, event));
    root.querySelector(`#${KEYBOARD_RESET_ID}`).addEventListener('click', event => safeCall(handlers.onKeyboardReset, event));

    const backStatus = root.querySelector(`#${BACK_STATUS_ID}`);
    const draftStatus = root.querySelector(`#${DRAFTS_STATUS_ID}`);
    return {
        root,
        setBackStatus(status) { backStatus.textContent = BACK_STATUS[status] || ''; },
        setDraftStatus(status) {
            draftStatus.textContent = draftStatusText(status || {});
            draftStatus.classList.toggle('warning', status?.kind === 'error' || status?.kind === 'unscoped');
        },
        setKeyboardStatus(status) {
            root.querySelector(`#${KEYBOARD_STATUS_ID}`).textContent = ({
                reset: '已复位，点一下输入框即可打字。',
                normal: '输入栏位置正常，无需复位。',
                unavailable: '此浏览器测不到键盘位置，自动上移未启用，仍可手动复位。',
            })[status] || '';
        },
    };
}

/** 轻提示。优先用酒馆自带的 toastr, 没有时退回控制台。 */
export function showToast(message, { type = 'info', timeOut = 2000 } = {}) {
    const toastr = globalThis.toastr;
    if (toastr && typeof toastr[type] === 'function') {
        toastr[type](message, '', { timeOut, preventDuplicates: true });
        return;
    }
    console.info('[SwipeGuard]', message);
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
