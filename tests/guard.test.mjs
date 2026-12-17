import test from 'node:test';
import assert from 'node:assert/strict';
import { validMode, isNewSwipe } from '../policy.mjs';
import { createGuard } from '../guard.mjs';

function fixture({ mode = 'confirm', confirm = async () => true } = {}) {
    const message = { swipe_id: 1, swipes: ['a', 'b'] };
    const ctx = { chat: [message], chatId: 'one', swipe: { isAllowed: () => true } };
    let behavior = 'regenerate';
    let clicks = 0;
    let guard;
    const event = () => ({ prevented: false, stopped: false,
        preventDefault() { this.prevented = true; },
        stopImmediatePropagation() { this.stopped = true; } });
    const row = { getAttribute: () => '0' };
    const button = { isConnected: true, closest: () => row, matches: () => true,
        click() { clicks++; void guard.intercept(event(), button); } };
    guard = createGuard({ context: () => ctx, behaviorFor: () => behavior, getMode: () => mode, confirm });
    return { ctx, message, button, event, guard, clicks: () => clicks,
        setMode: v => { mode = v; }, setBehavior: v => { behavior = v; } };
}

test('default and overswipe classification', () => {
    assert.equal(validMode('bad'), 'confirm');
    assert.equal(isNewSwipe({}, 'regenerate'), true);
    assert.equal(isNewSwipe({ swipe_id: 0, swipes: ['a', 'b'] }, 'regenerate'), false);
    assert.equal(isNewSwipe({ is_user: true }, 'regenerate'), false);
    assert.equal(isNewSwipe({ is_system: true }, 'regenerate'), false);
    assert.equal(isNewSwipe({}, 'loop'), false);
    assert.equal(isNewSwipe({ extra: { swipeable: false } }, 'regenerate'), false);
});

test('confirmation replays exactly once; cancel leaves state untouched', async () => {
    const yes = fixture();
    const e = yes.event();
    await yes.guard.intercept(e, yes.button);
    assert.equal(e.prevented && e.stopped, true);
    assert.equal(yes.clicks(), 1);
    const no = fixture({ confirm: async () => false });
    await no.guard.intercept(no.event(), no.button);
    assert.equal(no.clicks(), 0);
    assert.equal(no.message.swipe_id, 1);
});

test('block, off, existing swipes and looping are respected', async () => {
    const f = fixture({ mode: 'block', confirm: () => { throw Error('unexpected'); } });
    const blocked = f.event();
    await f.guard.intercept(blocked, f.button);
    assert.equal(blocked.prevented, true);
    f.setMode('off');
    const off = f.event();
    await f.guard.intercept(off, f.button);
    assert.equal(off.prevented, false);
    f.setMode('confirm');
    f.message.swipe_id = 0;
    const existing = f.event();
    await f.guard.intercept(existing, f.button);
    assert.equal(existing.prevented, false);
    f.message.swipe_id = 1;
    f.setBehavior('loop');
    const loop = f.event();
    await f.guard.intercept(loop, f.button);
    assert.equal(loop.prevented, false);
});

test('pending prompts do not overlap and stale chat cannot replay', async () => {
    let resolve;
    let prompts = 0;
    const f = fixture({ confirm: () => { prompts++; return new Promise(r => { resolve = r; }); } });
    const first = f.guard.intercept(f.event(), f.button);
    await f.guard.intercept(f.event(), f.button);
    assert.equal(prompts, 1);
    f.ctx.chatId = 'two';
    resolve(true);
    await first;
    assert.equal(f.clicks(), 0);
});

test('changed branch or disconnected button cannot replay', async () => {
    let resolve;
    const f = fixture({ confirm: () => new Promise(r => { resolve = r; }) });
    const first = f.guard.intercept(f.event(), f.button);
    f.message.swipe_id = 0;
    resolve(true);
    await first;
    assert.equal(f.clicks(), 0);
    f.message.swipe_id = 1;
    const second = f.guard.intercept(f.event(), f.button);
    f.button.isConnected = false;
    resolve(true);
    await second;
    assert.equal(f.clicks(), 0);
});
