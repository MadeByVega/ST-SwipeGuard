import test from 'node:test';
import assert from 'node:assert/strict';
import { createBackGuard, isGuardState, BACK_MARK } from '../back-guard.mjs';

// 模拟浏览器会话历史: back() 像真浏览器一样异步, 由测试调用 settle() 派发 popstate。
// 若退到最底层之前(离开酒馆), left 置 true。
function fakeHistory(initialState = null) {
    const entries = [{ state: initialState }];
    let index = 0;
    const queued = [];
    const h = {
        left: false,
        pushes: 0,
        get state() { return entries[index].state; },
        get length() { return entries.length; },
        pushState(state, _title, _url) {
            entries.splice(index + 1);
            entries.push({ state: structuredClone(state) });
            index++;
            h.pushes++;
        },
        back() { queued.push(-1); },
        forward() { queued.push(1); },
        settle(onPop) {
            while (queued.length) {
                const step = queued.shift();
                if (index + step < 0) { h.left = true; continue; }
                if (index + step >= entries.length) continue;
                index += step;
                onPop();
            }
        },
    };
    return h;
}

function fakeTimers() {
    let now = 0;
    let id = 0;
    const tasks = new Map();
    return {
        setTimeout(fn, ms) { tasks.set(++id, { fn, at: now + ms }); return id; },
        clearTimeout(t) { tasks.delete(t); },
        advance(ms) {
            now += ms;
            for (const [key, task] of [...tasks]) {
                if (task.at <= now) { tasks.delete(key); task.fn(); }
            }
        },
    };
}

function setup({ state = null, layers = 0, activation = { isActive: false } } = {}) {
    const history = fakeHistory(state);
    const timers = fakeTimers();
    const notes = [];
    const statuses = [];
    let open = layers;
    const guard = createBackGuard({
        history, location: { href: 'http://127.0.0.1:8000/' }, userActivation: activation, timers,
        closeTopLayer: () => (open > 0 ? (open--, true) : false),
        notify: m => notes.push(m), onStatus: s => statuses.push(s),
    });
    const tap = () => { activation.isActive = true; guard.onActivation({ isTrusted: true }); activation.isActive = false; };
    // 用户侧滑返回一次。
    const swipeBack = () => { history.back(); history.settle(() => guard.onPopState()); };
    return { history, timers, notes, statuses, guard, tap, swipeBack, activation, openLayer: () => { open++; } };
}

test('no history entry is added without user activation', () => {
    const t = setup();
    t.guard.setEnabled(true);
    assert.equal(t.history.pushes, 0);
    assert.equal(t.guard.status, 'waiting');
    t.guard.onActivation({ isTrusted: false });
    assert.equal(t.history.pushes, 0);
    // 有激活 API 时, 可信事件但浏览器认为没有激活(如 Esc 键)也不追加。
    t.guard.onActivation({ isTrusted: true });
    assert.equal(t.history.pushes, 0);
    t.tap();
    assert.equal(t.history.pushes, 1);
    assert.equal(t.guard.status, 'armed');
});

test('first back hints and stays; second back within 2s leaves', () => {
    const t = setup();
    t.guard.setEnabled(true);
    t.tap();
    t.swipeBack();
    assert.equal(t.history.left, false);
    assert.deepEqual(t.notes, ['再返回一次将离开酒馆']);
    assert.equal(t.guard.status, 'leaving');
    t.timers.advance(1999);
    t.swipeBack();
    assert.equal(t.history.left, true);
    assert.equal(t.notes.length, 1);
});

test('after 2s it resets and re-arms only on the next activation', () => {
    const t = setup();
    t.guard.setEnabled(true);
    t.tap();
    t.swipeBack();
    t.tap(); // 提示期间点按不会追加第二条记录
    assert.equal(t.history.pushes, 1);
    t.timers.advance(2000);
    assert.equal(t.guard.status, 'waiting');
    assert.equal(t.history.pushes, 1);
    t.tap();
    assert.equal(t.history.pushes, 2);
    t.swipeBack();
    assert.equal(t.history.left, false);
    assert.equal(t.notes.length, 2);
});

test('timeout re-arms at once when the browser still reports activation', () => {
    const t = setup();
    t.guard.setEnabled(true);
    t.tap();
    t.swipeBack();
    t.activation.isActive = true;
    t.timers.advance(2000);
    t.activation.isActive = false;
    assert.equal(t.guard.status, 'armed');
});

test('an open menu or popup is closed first without the exit hint', () => {
    const t = setup({ layers: 1 });
    t.guard.setEnabled(true);
    t.tap();
    t.swipeBack();
    assert.equal(t.history.left, false);
    assert.equal(t.notes.length, 0);
    assert.equal(t.guard.status, 'waiting');
    t.tap();
    t.swipeBack();
    assert.deepEqual(t.notes, ['再返回一次将离开酒馆']);
});

test('at most one guard entry; repeated taps never stack history', () => {
    const t = setup();
    t.guard.setEnabled(true);
    for (let i = 0; i < 10; i++) t.tap();
    assert.equal(t.history.pushes, 1);
    t.swipeBack();
    t.swipeBack();
    assert.equal(t.history.left, true);
});

test('host state is preserved and non-object state is not rewritten', () => {
    const t = setup({ state: { host: 1 } });
    t.guard.setEnabled(true);
    t.tap();
    assert.deepEqual(t.history.state, { host: 1, [BACK_MARK]: true });
    t.swipeBack();
    assert.deepEqual(t.history.state, { host: 1 });
    const s = setup({ state: 'route' });
    s.guard.setEnabled(true);
    s.tap();
    assert.equal(s.history.pushes, 0);
});

test('disabling steps off the guard entry so one back leaves', () => {
    const t = setup();
    t.guard.setEnabled(true);
    t.tap();
    t.guard.setEnabled(false);
    t.history.settle(() => t.guard.onPopState()); // 插件自己的 back
    assert.equal(isGuardState(t.history.state), false);
    assert.equal(t.notes.length, 0);
    t.tap();
    assert.equal(t.history.pushes, 1);
    t.swipeBack();
    assert.equal(t.history.left, true);
});

test('disabled during the exit window cancels the timer and stays off', () => {
    const t = setup();
    t.guard.setEnabled(true);
    t.tap();
    t.swipeBack();
    t.guard.setEnabled(false);
    t.activation.isActive = true;
    t.timers.advance(5000);
    assert.equal(t.history.pushes, 1);
    assert.equal(t.guard.status, 'off');
});

test('reload while on the guard entry counts as armed; disabled reload steps off', () => {
    const on = setup({ state: { [BACK_MARK]: true } });
    on.guard.setEnabled(true);
    assert.equal(on.guard.status, 'armed');
    const off = setup({ state: { [BACK_MARK]: true } });
    off.guard.setEnabled(false);
    off.history.settle(() => off.guard.onPopState());
    assert.equal(off.history.left, true); // 单条记录的假历史里退一步即离开, 说明确实发起了 back
});

test('popstate from host navigation that is not ours is ignored', () => {
    const t = setup();
    t.guard.setEnabled(true);
    t.tap();
    t.history.pushState({ hostRoute: 2 }, '', '/');
    t.swipeBack(); // 宿主记录 -> 标记记录
    assert.equal(t.notes.length, 0);
    assert.equal(t.guard.status, 'armed');
    t.swipeBack(); // 标记记录 -> 原始记录
    assert.equal(t.notes.length, 1);
});
