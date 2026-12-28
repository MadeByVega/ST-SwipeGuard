import test from 'node:test';
import assert from 'node:assert/strict';
import { createKeyboardAvoidance } from '../keyboard.mjs';

class Events {
    listeners = new Map();
    addEventListener(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, new Set()); this.listeners.get(type).add(fn); }
    removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
    emit(type, target = this) { for (const fn of this.listeners.get(type) || []) fn({ type, target }); }
}
class Style {
    values = new Map();
    getPropertyValue(key) { return this.values.get(key)?.[0] || ''; }
    getPropertyPriority(key) { return this.values.get(key)?.[1] || ''; }
    setProperty(key, value, priority = '') { this.values.set(key, [String(value), priority]); }
    removeProperty(key) { this.values.delete(key); }
}
function harness({ visual = true, mobile = true, baseline = 780, screenHeight = 800, hasResize = true } = {}) {
    const doc = Object.assign(new Events(), { documentElement: {}, visibilityState: 'visible', activeElement: null });
    const vv = Object.assign(new Events(), { height: baseline, offsetTop: 0, scale: 1 });
    const win = Object.assign(new Events(), { visualViewport: visual ? vv : undefined,
        navigator: { userAgent: mobile ? 'Android Brave' : 'desktop' },
        screen: { width: 400, height: screenHeight, availHeight: screenHeight, orientation: { type: 'portrait-primary' } },
        getComputedStyle: () => ({ boxSizing: 'border-box' }),
    });
    const observers = {};
    if (hasResize) win.ResizeObserver = class {
        constructor(fn) { this.fn = fn; observers.resize = this; }
        observe() {} disconnect() {}
    };
    win.MutationObserver = class {
        constructor(fn) { this.fn = fn; if (!observers.mutation) observers.mutation = this; else observers.visibility = this; }
        observe() {} disconnect() {}
    };
    const frames = new Map(); const timers = new Map(); let serial = 0;
    win.requestAnimationFrame = fn => { const id = ++serial; frames.set(id, fn); return id; };
    win.cancelAnimationFrame = id => frames.delete(id);
    win.setTimeout = fn => { const id = ++serial; timers.set(id, fn); return id; };
    win.clearTimeout = id => timers.delete(id);
    const flush = () => { const pending = [...frames.values()]; frames.clear(); for (const fn of pending) fn(); };
    const tick = () => { const pending = [...timers.values()]; timers.clear(); for (const fn of pending) fn(); flush(); };
    let baseBottom = baseline, shellHeight = baseline - 50;
    const shell = { style: new Style(), isConnected: true, getClientRects: () => [1], contains: () => true,
        getBoundingClientRect: () => ({ height: shellHeight }), offsetHeight: shellHeight };
    const input = { isConnected: true, getClientRects: () => [1], value: '中文草稿', selectionStart: 2, selectionEnd: 2 };
    const bar = { isConnected: true, getClientRects: () => [1], contains: () => true, getBoundingClientRect: () => {
        const height = parseFloat(shell.style.getPropertyValue('height'));
        const delta = Number.isFinite(height) ? shellHeight - height : 0;
        return { bottom: baseBottom - delta };
    } };
    const nodes = { sheld: shell, send_textarea: input, form_sheld: bar };
    doc.getElementById = id => nodes[id] || null;
    const controller = createKeyboardAvoidance({ win, doc });
    const focus = () => { doc.activeElement = input; doc.emit('focusin', input); flush(); };
    const blur = () => { doc.activeElement = null; doc.emit('focusout', input); flush(); };
    const viewport = (height, offset = 0, emit = true) => { vv.height = height; vv.offsetTop = offset; if (emit) vv.emit('resize'); flush(); };
    return { doc, win, vv, shell, input, bar, nodes, observers, controller, flush, tick, focus, blur, viewport,
        bottom: () => bar.getBoundingClientRect().bottom,
        setBottom: n => { baseBottom = n; },
        setShellHeight: n => { shellHeight = n; },
        timers, frames };
}

test('already resized shell stays put; genuine obstruction and offset are corrected without double lift', () => {
    const t = harness(); t.focus();
    t.setBottom(500); t.viewport(500);
    assert.equal(t.shell.style.getPropertyValue('height'), '');
    t.setBottom(780); t.viewport(480, 30);
    assert.equal(t.bottom(), 510);
    assert.equal(t.shell.style.getPropertyValue('height'), '460px');
    t.vv.emit('scroll'); t.flush();
    assert.equal(t.bottom(), 510);
    assert.equal(t.shell.style.getPropertyValue('height'), '460px');
    assert.equal(t.input.value, '中文草稿'); assert.equal(t.input.selectionStart, 2);
    t.blur(); assert.equal(t.shell.style.getPropertyValue('height'), '');
    t.controller.destroy();
});

test('keyboard closes, rotates and changes bar height without retaining a stale correction', () => {
    const t = harness(); t.focus(); t.viewport(480);
    assert.equal(t.bottom(), 480);
    t.setBottom(750); t.win.emit('resize'); t.flush(); assert.equal(t.bottom(), 480);
    t.setBottom(780); t.viewport(780); assert.equal(t.shell.style.getPropertyValue('height'), '');
    t.win.screen.orientation.type = 'landscape-primary'; t.win.screen.availHeight = 400;
    t.setBottom(380); t.viewport(380); assert.equal(t.shell.style.getPropertyValue('height'), '');
    t.controller.destroy();
});

test('manual reset works after blur and without a prior obstruction event, including when auto is off', () => {
    const t = harness(); t.controller.setEnabled(false); t.focus(); t.blur();
    t.viewport(480, 0, false);
    assert.equal(t.controller.reset(), 'reset');
    t.focus(); assert.equal(t.bottom(), 480);
    t.blur(); assert.equal(t.shell.style.getPropertyValue('height'), '');
    t.focus(); assert.equal(t.shell.style.getPropertyValue('height'), '');
    t.controller.destroy();
});

test('manual feedback can report a confirmed visible bar and still schedules the next check', () => {
    const t = harness(); t.focus(); t.setBottom(480); t.viewport(480); t.blur();
    assert.equal(t.controller.reset(), 'normal');
    t.setBottom(780); t.focus(); assert.equal(t.bottom(), 480);
    t.controller.destroy();
});

test('bounded retries and repeated tap detect viewport change without an event', () => {
    const t = harness(); t.focus(); t.viewport(480, 0, false); t.tick();
    assert.equal(t.bottom(), 480);
    t.viewport(780); assert.equal(t.shell.style.getPropertyValue('height'), '');
    t.viewport(500, 0, false); t.doc.emit('pointerup', t.input); t.flush();
    assert.equal(t.bottom(), 500);
    t.blur(); assert.equal(t.timers.size, 0);
    t.controller.destroy();
});

test('window baseline detects small keyboard in split screen and avoids desktop or zoom', () => {
    const t = harness({ baseline: 550, screenHeight: 1000 }); t.focus(); t.viewport(500);
    assert.equal(t.bottom(), 500);
    t.vv.scale = 1.5; t.vv.emit('resize'); t.flush(); assert.equal(t.shell.style.getPropertyValue('height'), '');
    t.controller.destroy();
    const desktop = harness({ mobile: false }); desktop.focus(); desktop.viewport(450);
    assert.equal(desktop.shell.style.getPropertyValue('height'), ''); desktop.controller.destroy();
});

test('restore preserves host height and external edits; lifecycle and replacement clean up', () => {
    const t = harness(); t.shell.style.setProperty('height', 'calc(100% - 4px)', '');
    t.focus(); t.viewport(480); assert.equal(t.bottom(), 480);
    t.doc.visibilityState = 'hidden'; t.doc.emit('visibilitychange');
    assert.equal(t.shell.style.getPropertyValue('height'), 'calc(100% - 4px)');
    t.doc.visibilityState = 'visible'; t.doc.emit('visibilitychange'); t.flush(); assert.equal(t.bottom(), 480);
    t.shell.style.setProperty('height', '77px'); t.controller.setEnabled(false);
    assert.equal(t.shell.style.getPropertyValue('height'), '77px');
    t.controller.reset(); t.win.emit('pagehide'); t.win.emit('pageshow'); t.flush();
    t.blur(); t.focus(); assert.equal(t.shell.style.getPropertyValue('height'), '77px');
    t.controller.destroy(); assert.equal(t.timers.size, 0); assert.equal(t.frames.size, 0);
});

test('CSSOM-normalized fractional height restores the exact host value and priority', () => {
    const t = harness();
    t.shell.style.setProperty('height', 'calc(100% - 4px)', 'important');
    const set = t.shell.style.setProperty.bind(t.shell.style);
    t.shell.style.setProperty = (key, value, priority) => {
        const match = /^(\d+\.\d+)px$/.exec(value);
        set(key, match ? `${Number(match[1]).toFixed(3)}px` : value, priority);
    };
    t.focus(); t.viewport(480.3333435058594);
    assert.equal(t.shell.style.getPropertyValue('height'), '430.333px');
    t.blur();
    assert.equal(t.shell.style.getPropertyValue('height'), 'calc(100% - 4px)');
    assert.equal(t.shell.style.getPropertyPriority('height'), 'important');
    t.controller.destroy();
});

test('missing viewport reports unavailable and makes no claim of automatic movement', () => {
    const t = harness({ visual: false }); t.focus();
    assert.equal(t.controller.reset(), 'unavailable');
    assert.equal(t.shell.style.getPropertyValue('height'), ''); t.controller.destroy();
});

test('replacement restores old shell, observes new input and ignores unrelated mutations', () => {
    const t = harness(); t.focus(); t.viewport(480);
    const oldShell = t.shell;
    const replacement = { style: new Style(), isConnected: true, getClientRects: () => [1], contains: () => true,
        getBoundingClientRect: () => ({ height: 730 }), offsetHeight: 730 };
    const replacementInput = { isConnected: true, getClientRects: () => [1], value: '新草稿', selectionStart: 1 };
    const replacementBar = { isConnected: true, getClientRects: () => [1], contains: () => true, getBoundingClientRect: () => {
        const height = parseFloat(replacement.style.getPropertyValue('height'));
        return { bottom: 780 - (Number.isFinite(height) ? 730 - height : 0) };
    } };
    t.nodes.sheld = replacement; t.nodes.send_textarea = replacementInput; t.nodes.form_sheld = replacementBar;
    t.doc.activeElement = replacementInput; t.observers.mutation.fn(); t.flush();
    assert.equal(oldShell.style.getPropertyValue('height'), '');
    assert.equal(replacementBar.getBoundingClientRect().bottom, 480);
    t.observers.mutation.fn(); assert.equal(t.frames.size, 0);
    assert.equal(replacementInput.value, '新草稿');
    t.controller.destroy(); assert.equal(replacement.style.getPropertyValue('height'), '');
});

test('only the real chat input is eligible and disabling removes pending manual work', () => {
    const t = harness(); const popup = { isConnected: true };
    t.doc.activeElement = popup; t.viewport(480); t.doc.emit('focusin', popup); t.flush();
    assert.equal(t.shell.style.getPropertyValue('height'), '');
    assert.equal(t.controller.reset(), 'reset'); t.controller.setEnabled(false);
    t.focus(); t.tick(); assert.equal(t.shell.style.getPropertyValue('height'), '');
    t.controller.destroy();
});

test('hiding and showing the chat restores and rechecks without reacting to own style writes', () => {
    const t = harness(); t.focus(); t.viewport(480);
    t.observers.visibility.fn(); assert.equal(t.frames.size, 0);
    t.input.isConnected = false; t.observers.visibility.fn();
    assert.equal(t.shell.style.getPropertyValue('height'), '');
    t.input.isConnected = true; t.observers.visibility.fn(); t.flush();
    assert.equal(t.bottom(), 480); t.controller.destroy();
});

test('without ResizeObserver unrelated mutations do not request repeated measurements', () => {
    const t = harness({ hasResize: false }); t.focus(); t.viewport(480);
    t.observers.mutation.fn(); t.observers.mutation.fn();
    assert.equal(t.frames.size, 0); assert.equal(t.bottom(), 480);
    t.controller.destroy();
});

test('a host constraint that prevents the full bar moving leaves host styles alone', () => {
    const t = harness();
    t.bar.getBoundingClientRect = () => ({ bottom: 780 });
    t.focus(); t.viewport(480);
    assert.equal(t.shell.style.getPropertyValue('height'), '');
    t.controller.destroy();
});
