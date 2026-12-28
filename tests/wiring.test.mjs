import test from 'node:test';
import assert from 'node:assert/strict';

// 最小假 DOM, 只够 index.js 与 ui.js 挂载设置和接线。
class FakeElement extends EventTarget {
    constructor(tag) {
        super();
        this.tagName = tag.toUpperCase();
        this.children = [];
        this.attributes = {};
        this.parent = null;
        this.textContent = '';
        this.value = '';
        this.checked = false;
        const classes = new Set();
        this.classList = { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)), contains: c => classes.has(c) };
    }
    set className(v) { this.attributes.class = v; }
    get id() { return this.attributes.id; }
    setAttribute(k, v) { this.attributes[k] = String(v); }
    getAttribute(k) { return this.attributes[k] ?? null; }
    append(...nodes) { for (const n of nodes) { n.parent = this; this.children.push(n); } }
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this); this.parent = null; }
    get isConnected() { let n = this; while (n.parent) n = n.parent; return n === fakeDocument.body; }
    *walk() { for (const c of this.children) { yield c; yield* c.walk(); } }
    querySelector(sel) {
        const id = /^#([\w-]+)$/.exec(sel)?.[1];
        if (!id) return null;
        for (const n of this.walk()) if (n.id === id) return n;
        return null;
    }
    querySelectorAll() { return []; }
}

const listeners = [];
const fakeDocument = Object.assign(new EventTarget(), {
    readyState: 'complete',
    visibilityState: 'visible',
    body: new FakeElement('body'),
    createElement: tag => new FakeElement(tag),
    getElementById(id) { for (const n of this.body.walk()) if (n.id === id) return n; return null; },
    querySelector: () => null,
    querySelectorAll: () => [],
});
const origAdd = fakeDocument.addEventListener.bind(fakeDocument);
fakeDocument.addEventListener = (type, fn, opts) => { listeners.push(type); origAdd(type, fn, opts); };

test('index wires settings, toggles and listeners without the host modules', async () => {
    const container = new FakeElement('div');
    container.setAttribute('id', 'extensions_settings2');
    fakeDocument.body.append(container);
    const textarea = new FakeElement('textarea');
    textarea.setAttribute('id', 'send_textarea');
    fakeDocument.body.append(textarea);

    const saved = [];
    const handlers = {};
    const historyState = { pushes: 0, state: null };
    globalThis.document = fakeDocument;
    globalThis.history = { get state() { return historyState.state; }, pushState(s) { historyState.state = s; historyState.pushes++; }, back() {} };
    globalThis.location = { href: 'http://127.0.0.1:8000/' };
    globalThis.addEventListener = () => {};
    globalThis.requestAnimationFrame = () => 1;
    globalThis.cancelAnimationFrame = () => {};
    globalThis.SillyTavern = { getContext: () => ctx };
    const ctx = {
        extensionSettings: {},
        saveSettingsDebounced: () => saved.push(true),
        eventSource: { on: (type, fn) => { handlers[type] = fn; } },
        eventTypes: { CHAT_CHANGED: 'chat_changed', MESSAGE_SENT: 'message_sent', APP_READY: 'app_ready' },
        chat: [],
    };
    const errors = [];
    const origError = console.error;
    console.error = (...args) => errors.push(args[0]);
    try {
        await import('../index.js');
        await new Promise(r => setTimeout(r, 50));
    } finally {
        console.error = origError;
    }

    const back = fakeDocument.getElementById('swipe_guard_back');
    const drafts = fakeDocument.getElementById('swipe_guard_drafts');
    const keyboard = fakeDocument.getElementById('swipe_guard_keyboard');
    const reset = fakeDocument.getElementById('swipe_guard_keyboard_reset');
    assert.ok(back && drafts && keyboard && reset, 'all settings mounted');
    assert.equal(reset.textContent, '复位输入栏');
    assert.equal(Array.from(reset.textContent).length, 5);
    assert.equal(reset.tagName, 'BUTTON');
    assert.equal(reset.getAttribute('type'), 'button');
    const buttonStyle = Object.fromEntries(reset.getAttribute('style').split(';')
        .map(rule => rule.trim()).filter(Boolean).map(rule => rule.split(':').map(part => part.trim())));
    assert.equal(buttonStyle.width, 'fit-content');
    assert.equal(buttonStyle['max-width'], '100%');
    assert.equal(buttonStyle['white-space'], 'nowrap');
    assert.equal(buttonStyle['word-break'], 'keep-all');
    assert.equal(buttonStyle.padding, '3px 10px');
    assert.equal(back.checked, true);
    assert.equal(drafts.checked, true);
    assert.equal(keyboard.checked, true);
    assert.equal(fakeDocument.getElementById('swipe_guard_back_status').textContent, '状态：点一下页面任意位置后生效');
    // 本环境里 user.js 不可加载, 草稿保护必须知道身份不明
    assert.ok(errors.some(e => String(e).includes('无法确认当前酒馆用户')));
    assert.ok(errors.some(e => String(e).includes('重抽保护未启用')));
    for (const type of ['click', 'keydown', 'pointerup', 'touchend', 'input']) assert.ok(listeners.includes(type), type);
    assert.ok(handlers.chat_changed && handlers.message_sent);
    assert.match(fakeDocument.getElementById('swipe_guard_drafts_status').textContent, /无法确认当前酒馆用户/);

    back.checked = false;
    back.dispatchEvent(new Event('change'));
    assert.equal(saved.length, 1);
    assert.equal(ctx.extensionSettings.st_swipe_guard.backGuard, false);
    assert.equal(fakeDocument.getElementById('swipe_guard_back_status').textContent, '状态：已关闭');
    assert.equal(historyState.pushes, 0);
    keyboard.checked = false;
    keyboard.dispatchEvent(new Event('change'));
    assert.equal(ctx.extensionSettings.st_swipe_guard.keyboard, false);
    const keyboardStatus = fakeDocument.getElementById('swipe_guard_keyboard_status');
    assert.equal(keyboardStatus.textContent, '输入栏不见或位置不对时点这里。');
    reset.dispatchEvent(new Event('click'));
    assert.equal(keyboardStatus.textContent, '此浏览器测不到键盘位置，自动上移未启用，仍可手动复位。');
});
