import { mountSettings, confirmSwipe, showToast } from './ui.js?v=1.1.1-beta.1';
import { validMode } from './policy.mjs?v=1.1.1-beta.1';
import { createGuard } from './guard.mjs?v=1.1.1-beta.1';
import { createBackGuard, createLayerCloser } from './back-guard.mjs?v=1.1.1-beta.1';
import { createDrafts } from './drafts.mjs?v=1.1.1-beta.1';
import { createKeyboardAvoidance } from './keyboard.mjs?v=1.1.1-beta.1';

const KEY = 'st_swipe_guard';
const INPUT_ID = 'send_textarea';
let mode = 'confirm';
let guard;
let backGuard;
let drafts;
let userHandle = null;

const context = () => globalThis.SillyTavern?.getContext?.();

function intercept(event, button) {
    if (guard) void guard.intercept(event, button);
}

function onClick(event) {
    const button = event.target?.closest?.('.last_mes .swipe_right');
    if (button) intercept(event, button);
}

function onSwipedLeft(event) {
    const ctx = context();
    if (mode === 'off' || ctx?.powerUserSettings?.gestures === false || ctx?.Popup?.util?.isPopupOpen?.() ||
        !event.target?.closest?.('#sheld') || document.querySelector('#curEditTextarea')) return;
    // SillyTavern's swiped-left handler triggers the last visible right arrow via jQuery.
    const button = globalThis.jQuery?.('.swipe_right:last');
    if (button?.length && button.is(':visible')) intercept(event, button[0]);
}

function localStore() {
    try {
        return globalThis.localStorage ?? null;
    } catch {
        return null;
    }
}

// 草稿归属: 用户 / 单人或群聊 / 角色头像文件或群 ID / 聊天文件。任何一项拿不到就不存不恢复。
function draftScope() {
    const ctx = context();
    if (!ctx || !userHandle) return null;
    const chatId = ctx.getCurrentChatId?.() ?? ctx.chatId;
    if (typeof chatId !== 'string' || !chatId) return null;
    if (ctx.groupId !== undefined && ctx.groupId !== null && ctx.groupId !== '') {
        return { user: userHandle, kind: 'group', owner: String(ctx.groupId), chatId };
    }
    const avatar = ctx.characters?.[ctx.characterId]?.avatar;
    if (typeof avatar !== 'string' || !avatar) return null;
    return { user: userHandle, kind: 'char', owner: avatar, chatId };
}

async function loadUserHandle() {
    try {
        const user = await import(new URL('../../../user.js', import.meta.url).href);
        const handle = user.getCurrentUserHandle?.();
        return typeof handle === 'string' && handle ? handle : null;
    } catch (error) {
        console.error('[SwipeGuard] 无法确认当前酒馆用户, 草稿保护不会保存', error);
        return null;
    }
}

function saveSetting(ctx, patch) {
    ctx.extensionSettings[KEY] = { ...ctx.extensionSettings[KEY], ...patch };
    ctx.saveSettingsDebounced();
}

async function initSwipeGuard() {
    // Resolve relative to the extension URL, including installations under a URL prefix.
    const script = await import(new URL('../../../../script.js', import.meta.url).href);
    const getOverswipeBehavior = script.getOverswipeBehavior;
    if (typeof getOverswipeBehavior !== 'function') throw new Error('当前酒馆版本未提供重抽行为查询');
    guard = createGuard({ context, behaviorFor: getOverswipeBehavior, getMode: () => mode, confirm: confirmSwipe });
    document.addEventListener('click', onClick, true);
    document.addEventListener('swiped-left', onSwipedLeft, true);
}

async function init() {
    const ctx = context();
    if (!ctx?.extensionSettings) {
        console.error('[SwipeGuard] 扩展未启用', new Error('酒馆扩展设置尚未就绪'));
        return;
    }
    const saved = ctx.extensionSettings[KEY] || {};
    mode = validMode(saved.mode);
    const settings = { mode, backGuard: saved.backGuard !== false, drafts: saved.drafts !== false, keyboard: saved.keyboard !== false };
    userHandle = await loadUserHandle();

    let lastDraftError = false;
    let view = null;
    backGuard = createBackGuard({
        history: globalThis.history,
        location: globalThis.location,
        userActivation: globalThis.navigator?.userActivation,
        closeTopLayer: createLayerCloser(document),
        notify: message => showToast(message, { timeOut: 2000 }),
        onStatus: status => view?.setBackStatus(status),
    });
    drafts = createDrafts({
        storage: localStore(),
        getScope: draftScope,
        getUser: () => userHandle,
        getInput: () => document.getElementById(INPUT_ID),
        onStatus: status => {
            view?.setDraftStatus(status);
            const failed = status.kind === 'error';
            if (failed && !lastDraftError) showToast('草稿没能存到本机浏览器，请留意输入内容', { type: 'warning', timeOut: 5000 });
            if (status.kind === 'saved' || status.kind === 'cleared') lastDraftError = false;
            else if (failed) lastDraftError = true;
        },
    });

    const keyboard = createKeyboardAvoidance({ win: globalThis, doc: document });
    keyboard.setEnabled(settings.keyboard);
    view = mountSettings(settings, {
        onMode(next) {
            mode = validMode(next);
            saveSetting(ctx, { mode });
        },
        onBackGuard(on, event) {
            saveSetting(ctx, { backGuard: on });
            backGuard.setEnabled(on, event);
        },
        onDrafts(on) {
            saveSetting(ctx, { drafts: on });
            enableDrafts(on, { purge: !on });
        },
        onKeyboard(on) {
            saveSetting(ctx, { keyboard: on });
            keyboard.setEnabled(on);
        },
        onKeyboardReset() { view?.setKeyboardStatus(keyboard.reset()); },
    });

    // 返回保护: 只在用户点按/按键产生激活时布置历史记录。
    for (const type of ['click', 'keydown', 'pointerup', 'touchend']) {
        document.addEventListener(type, event => backGuard.onActivation(event), { capture: true, passive: true });
    }
    globalThis.addEventListener('popstate', () => backGuard.onPopState());
    backGuard.setEnabled(settings.backGuard);

    // 草稿保护
    document.addEventListener('input', event => drafts.onInput(event), true);
    globalThis.addEventListener('pagehide', () => drafts.flush());
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') drafts.flush();
    });
    const events = ctx.eventTypes || ctx.event_types;
    // 没有切换聊天和发送事件时草稿无法安全清理, 整个草稿保护不启用。
    const draftsReady = !!(ctx.eventSource && events?.CHAT_CHANGED && events?.MESSAGE_SENT);
    if (draftsReady) {
        ctx.eventSource.on(events.CHAT_CHANGED, () => drafts.onChatChanged());
        ctx.eventSource.on(events.MESSAGE_SENT, id => {
            const message = context()?.chat?.[Number(id)];
            drafts.onMessageSent(message && message.is_user ? message.mes : undefined);
        });
        if (events.APP_READY) ctx.eventSource.on(events.APP_READY, () => drafts.restore());
    }
    const enableDrafts = (on, options) => {
        drafts.setEnabled(on && draftsReady, options);
        if (on && !draftsReady) view?.setDraftStatus({ kind: 'error', error: new Error('找不到酒馆事件接口，草稿保护未启用') });
        else if (on && !userHandle) view?.setDraftStatus({ kind: 'error', error: new Error('无法确认当前酒馆用户，草稿不会保存') });
    };
    enableDrafts(settings.drafts);

    try {
        await initSwipeGuard();
    } catch (error) {
        console.error('[SwipeGuard] 重抽保护未启用', error);
    }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => void init(), { once: true });
else void init();
