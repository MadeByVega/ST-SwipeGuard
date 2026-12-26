// 输入草稿保护: 只把用户亲手输入的内容存进本机浏览器 localStorage, 不上传, 不写酒馆设置。
// 草稿按 用户 / 单人或群聊 / 角色或群 / 聊天 分开存放; 任一身份信息不明时不存也不恢复, 避免串稿。

export const DRAFT_PREFIX = 'st-swipe-guard:draft:v1:';
const KINDS = ['char', 'group'];

function validPart(value) {
    return typeof value === 'string' && value !== '';
}

export function userPrefix(user) {
    return validPart(user) ? DRAFT_PREFIX + encodeURIComponent(user) + ':' : null;
}

/** scope: { user, kind: 'char'|'group', owner, chatId }。信息不全返回 null。 */
export function draftKey(scope) {
    if (!scope || !KINDS.includes(scope.kind)) return null;
    const parts = [scope.user, scope.kind, scope.owner, scope.chatId];
    if (!parts.every(validPart)) return null;
    return DRAFT_PREFIX + parts.map(encodeURIComponent).join(':');
}

/**
 * @param {object} deps
 * @param {Storage|null} deps.storage  不可用时传 null
 * @param {() => object|null} deps.getScope  当前聊天的 scope
 * @param {() => HTMLTextAreaElement|null} deps.getInput  酒馆输入框
 * @param {() => string|null} [deps.getUser]  当前酒馆用户, 关闭时只删本人的草稿
 * @param {(status: { kind: string, error?: unknown }) => void} [deps.onStatus]
 */
export function createDrafts({ storage, getScope, getInput, getUser = () => getScope()?.user, onStatus = () => {},
    debounceMs = 300, timers = globalThis, now = Date.now }) {
    let enabled = false;
    let boundKey = null; // 输入框当前内容所属的草稿
    let pending = null; // { key, text }
    let timer = null;

    const status = (kind, error) => onStatus(error === undefined ? { kind } : { kind, error });
    const currentKey = () => draftKey(getScope());

    function read(key) {
        if (!storage || !key) return null;
        try {
            const raw = storage.getItem(key);
            if (raw === null || raw === undefined) return null;
            const data = JSON.parse(raw);
            return data && typeof data.text === 'string' ? data.text : null;
        } catch (error) {
            status('error', error);
            return null;
        }
    }

    function write(key, text) {
        if (!storage) { status('error', new Error('浏览器本机存储不可用')); return false; }
        try {
            if (text === '') storage.removeItem(key);
            else storage.setItem(key, JSON.stringify({ v: 1, text, t: now() }));
        } catch (error) {
            status('error', error);
            return false;
        }
        status(text === '' ? 'cleared' : 'saved');
        return true;
    }

    function flush() {
        if (!pending) return;
        timers.clearTimeout(timer);
        timer = null;
        const { key, text } = pending;
        pending = null;
        write(key, text);
    }

    // 非用户触发的 input 事件(宿主发送后清空、插件恢复草稿等)一律不保存。
    function onInput(event) {
        if (!enabled || !event || event.isTrusted !== true) return;
        const input = getInput();
        if (!input || event.target !== input) return;
        const key = currentKey();
        if (!key) { status('unscoped'); return; }
        if (pending && pending.key !== key) flush();
        boundKey = key;
        pending = { key, text: input.value };
        timers.clearTimeout(timer);
        timer = timers.setTimeout(flush, debounceMs);
    }

    function setInput(input, value) {
        input.value = value;
        // 让宿主的输入框自适应高度等逻辑跟上; 这是合成事件, 自己的 onInput 会忽略它。
        input.dispatchEvent(new Event('input', { bubbles: true }));
    }

    /** 只在输入框完全为空时恢复, 已有输入绝不覆盖。 */
    function restore() {
        if (!enabled) return false;
        const key = currentKey();
        boundKey = key;
        if (!key) return false;
        const input = getInput();
        if (!input || input.value !== '') return false;
        const text = read(key);
        if (!text) return false;
        setInput(input, text);
        status('restored');
        return true;
    }

    function onChatChanged() {
        if (!enabled) return;
        flush();
        const oldKey = boundKey;
        const newKey = currentKey();
        const input = getInput();
        // 输入框里是上一个聊天已安全存下的草稿时才清掉; 没存上的内容留在原处, 不丢字。
        if (input && input.value !== '' && oldKey && oldKey !== newKey && read(oldKey) === input.value) {
            setInput(input, '');
        }
        restore();
    }

    /**
     * 消息发出后清掉对应草稿。宿主发送时会先清空输入框; 若输入框里已有新内容,
     * 只有存下的草稿与发出的文字完全一致时才删, 新写的草稿保留。
     */
    function onMessageSent(sentText) {
        if (!enabled) return;
        flush();
        const key = currentKey();
        if (!key) return;
        const input = getInput();
        const stored = read(key);
        if (stored === null) return;
        if ((input && input.value === '') || (typeof sentText === 'string' && stored === sentText)) write(key, '');
    }

    /** 删除当前用户在本浏览器里存下的全部草稿。 */
    function purgeUser(user) {
        const prefix = userPrefix(user);
        if (!storage || !prefix) return 0;
        let removed = 0;
        try {
            const keys = [];
            for (let i = 0; i < storage.length; i++) {
                const key = storage.key(i);
                if (typeof key === 'string' && key.startsWith(prefix)) keys.push(key);
            }
            for (const key of keys) { storage.removeItem(key); removed++; }
        } catch (error) {
            status('error', error);
        }
        return removed;
    }

    function setEnabled(on, { purge = false } = {}) {
        enabled = !!on;
        if (enabled) {
            status(storage ? 'on' : 'error', storage ? undefined : new Error('浏览器本机存储不可用'));
            restore();
            return;
        }
        timers.clearTimeout(timer);
        timer = null;
        pending = null;
        boundKey = null;
        if (purge) purgeUser(getUser());
        status('off');
    }

    return { setEnabled, onInput, flush, restore, onChatChanged, onMessageSent, purgeUser,
        get enabled() { return enabled; } };
}
