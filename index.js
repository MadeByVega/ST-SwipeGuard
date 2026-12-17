import { mountSettings, confirmSwipe } from './ui.js';
import { validMode } from './policy.mjs';
import { createGuard } from './guard.mjs';

const KEY = 'st_swipe_guard';
let mode = 'confirm';
let guard;

const context = () => globalThis.SillyTavern?.getContext?.();

function intercept(event, button) {
    void guard.intercept(event, button);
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

async function init() {
    try {
        // Resolve relative to the extension URL, including installations under a URL prefix.
        const script = await import(new URL('../../../../script.js', import.meta.url).href);
        const getOverswipeBehavior = script.getOverswipeBehavior;
        if (typeof getOverswipeBehavior !== 'function') throw new Error('当前酒馆版本未提供重抽行为查询');
        guard = createGuard({ context, behaviorFor: getOverswipeBehavior, getMode: () => mode, confirm: confirmSwipe });
        const ctx = context();
        if (!ctx?.extensionSettings) throw new Error('酒馆扩展设置尚未就绪');
        mode = validMode(ctx.extensionSettings[KEY]?.mode);
        mountSettings(mode, next => {
            mode = validMode(next);
            ctx.extensionSettings[KEY] = { ...ctx.extensionSettings[KEY], mode };
            ctx.saveSettingsDebounced();
        });
        document.addEventListener('click', onClick, true);
        document.addEventListener('swiped-left', onSwipedLeft, true);
    } catch (error) {
        console.error('[SwipeGuard] 扩展未启用', error);
    }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
else void init();
