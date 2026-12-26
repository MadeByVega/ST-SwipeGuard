import test from 'node:test';
import assert from 'node:assert/strict';
import { createDrafts, draftKey, DRAFT_PREFIX } from '../drafts.mjs';

function memoryStorage() {
    const map = new Map();
    return {
        map,
        fail: false,
        get length() { return map.size; },
        key: i => [...map.keys()][i] ?? null,
        getItem: k => (map.has(k) ? map.get(k) : null),
        setItem(k, v) { if (this.fail) throw new Error('QuotaExceededError'); map.set(k, String(v)); },
        removeItem(k) { map.delete(k); },
    };
}

function fakeTimers() {
    const tasks = new Map();
    let id = 0;
    return {
        setTimeout(fn) { tasks.set(++id, fn); return id; },
        clearTimeout(t) { tasks.delete(t); },
        runAll() { for (const [k, fn] of [...tasks]) { tasks.delete(k); fn(); } },
    };
}

class FakeInput extends EventTarget {
    value = '';
    synthetic = 0;
    dispatchEvent(event) { this.synthetic++; return super.dispatchEvent(event); }
}

function setup({ storage = memoryStorage(), scope = { user: 'alice', kind: 'char', owner: 'Amy.png', chatId: 'Amy - 1' } } = {}) {
    const input = new FakeInput();
    const timers = fakeTimers();
    const statuses = [];
    const env = { scope };
    const drafts = createDrafts({ storage, timers, getScope: () => env.scope, getInput: () => input,
        onStatus: s => statuses.push(s), now: () => 1 });
    // 用户亲手输入: 可信 input 事件。
    const type = text => { input.value = text; drafts.onInput({ isTrusted: true, target: input }); };
    const switchTo = s => { env.scope = s; drafts.onChatChanged(); };
    const stored = s => { const raw = storage.getItem(draftKey(s ?? env.scope)); return raw && JSON.parse(raw).text; };
    return { input, timers, statuses, env, drafts, storage, type, switchTo, stored };
}

const amy = { user: 'alice', kind: 'char', owner: 'Amy.png', chatId: 'Amy - 1' };
const amy2 = { ...amy, chatId: 'Amy - 2' };
const group = { user: 'alice', kind: 'group', owner: '1700000', chatId: 'Amy - 1' };
const bob = { ...amy, user: 'bob' };

test('keys separate user, single/group, owner and chat; unknown identity has no key', () => {
    const keys = new Set([amy, amy2, group, bob, { ...amy, owner: 'Ben.png' }].map(draftKey));
    assert.equal(keys.size, 5);
    for (const key of keys) assert.ok(key.startsWith(DRAFT_PREFIX));
    assert.equal(draftKey(null), null);
    assert.equal(draftKey({ ...amy, user: '' }), null);
    assert.equal(draftKey({ ...amy, user: null }), null);
    assert.equal(draftKey({ ...amy, chatId: undefined }), null);
    assert.equal(draftKey({ ...amy, kind: 'other' }), null);
    // 分隔符不能造成串号
    assert.notEqual(draftKey({ ...amy, user: 'a:b', owner: 'c' }), draftKey({ ...amy, user: 'a', owner: 'b:c' }));
});

test('typing saves after debounce and flush; synthetic input is ignored', () => {
    const t = setup();
    t.drafts.setEnabled(true);
    t.type('你好');
    assert.equal(t.stored(), null);
    t.timers.runAll();
    assert.equal(t.stored(), '你好');
    t.input.value = '宿主改写';
    t.drafts.onInput({ isTrusted: false, target: t.input });
    t.drafts.flush();
    assert.equal(t.stored(), '你好');
    t.type('你好呀');
    t.drafts.flush();
    assert.equal(t.stored(), '你好呀');
});

test('reload restores into an empty box only, never overwriting existing input', () => {
    const storage = memoryStorage();
    const first = setup({ storage });
    first.drafts.setEnabled(true);
    first.type('写到一半');
    first.drafts.flush();

    const reload = setup({ storage });
    reload.drafts.setEnabled(true);
    assert.equal(reload.input.value, '写到一半');
    assert.equal(reload.statuses.at(-1).kind, 'restored');

    const busy = setup({ storage });
    busy.input.value = '已有内容';
    busy.drafts.setEnabled(true);
    assert.equal(busy.input.value, '已有内容');
    busy.input.value = ' ';
    assert.equal(busy.drafts.restore(), false);
    assert.equal(busy.input.value, ' ');
});

test('unknown identity neither saves nor restores', () => {
    const storage = memoryStorage();
    const t = setup({ storage, scope: null });
    t.drafts.setEnabled(true);
    t.type('秘密');
    t.drafts.flush();
    assert.equal(storage.length, 0);
    assert.equal(t.statuses.at(-1).kind, 'unscoped');
});

test('switching chat does not carry the old draft and restores the new one', () => {
    const t = setup();
    t.drafts.setEnabled(true);
    t.switchTo(amy2);
    t.type('二号的稿');
    t.drafts.flush();
    t.switchTo(amy);
    assert.equal(t.input.value, '');
    t.type('一号的稿'); // 未 flush 的输入在切换时先存到原聊天
    t.switchTo(group);
    assert.equal(t.input.value, '');
    assert.equal(t.stored(amy), '一号的稿');
    assert.equal(t.stored(group), null);
    t.switchTo(amy2);
    assert.equal(t.input.value, '二号的稿');
    t.switchTo(bob);
    assert.equal(t.input.value, '');
});

test('if saving failed, switching chat keeps the text in the box and reports the error', () => {
    const storage = memoryStorage();
    const t = setup({ storage });
    t.drafts.setEnabled(true);
    storage.fail = true;
    t.type('没存上的字');
    t.drafts.flush();
    assert.equal(t.statuses.at(-1).kind, 'error');
    assert.match(String(t.statuses.at(-1).error), /Quota/);
    t.switchTo(amy2);
    assert.equal(t.input.value, '没存上的字');
});

test('storage unavailable is reported, not silent', () => {
    const t = setup({ storage: null });
    t.drafts.setEnabled(true);
    assert.equal(t.statuses.at(-1).kind, 'error');
    t.type('x');
    t.drafts.flush();
    assert.equal(t.statuses.at(-1).kind, 'error');
});

test('successful send clears the matching draft', () => {
    const t = setup();
    t.drafts.setEnabled(true);
    t.type('发出去的话');
    // 宿主发送: 合成方式清空输入框, 然后触发 MESSAGE_SENT
    t.input.value = '';
    t.drafts.onMessageSent('发出去的话');
    assert.equal(t.stored(), null);
});

test('send clears even if the host altered the text, as long as the box was emptied', () => {
    const t = setup();
    t.drafts.setEnabled(true);
    t.type('原文');
    t.drafts.flush();
    t.input.value = '';
    t.drafts.onMessageSent('正则改写后的原文');
    assert.equal(t.stored(), null);
});

test('a new draft typed before MESSAGE_SENT is not deleted', () => {
    const t = setup();
    t.drafts.setEnabled(true);
    t.type('第一句');
    t.drafts.flush();
    t.input.value = '';
    t.type('第二句'); // 发送后马上写的新稿, 尚在防抖中
    t.drafts.onMessageSent('第一句');
    assert.equal(t.stored(), '第二句');
    // 其他扩展代发消息, 与草稿不同, 也不删
    t.drafts.onMessageSent('别的扩展发的');
    assert.equal(t.stored(), '第二句');
});

test('manually clearing the box clears the stored draft', () => {
    const t = setup();
    t.drafts.setEnabled(true);
    t.type('要删掉');
    t.drafts.flush();
    t.type('');
    t.drafts.flush();
    assert.equal(t.stored(), null);
    assert.equal(t.statuses.at(-1).kind, 'cleared');
});

test('disabling stops saving and purges only the current user drafts', () => {
    const storage = memoryStorage();
    storage.setItem('unrelated', 'keep');
    const other = setup({ storage, scope: bob });
    other.drafts.setEnabled(true);
    other.type('bob 的稿');
    other.drafts.flush();
    const t = setup({ storage });
    t.drafts.setEnabled(true);
    t.type('alice 的稿');
    t.drafts.flush();
    t.drafts.setEnabled(false, { purge: true });
    assert.equal(t.stored(), null);
    assert.equal(t.stored(bob), 'bob 的稿');
    assert.equal(storage.getItem('unrelated'), 'keep');
    t.type('关闭后输入');
    t.drafts.flush();
    assert.equal(t.stored(), null);
    t.switchTo(amy2);
    assert.equal(t.input.value, '关闭后输入');
});
