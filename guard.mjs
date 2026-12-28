import { isNewSwipe, sameSwipe } from './policy.mjs?v=1.1.1-beta.1';

export function createGuard({ context, behaviorFor, getMode, confirm }) {
    let pending = false;
    let replayButton = null;

    function candidate(button) {
        const ctx = context();
        if (!ctx?.swipe?.isAllowed?.() || !Array.isArray(ctx.chat) || !button?.isConnected) return null;
        const row = button.closest('.mes.last_mes.last_swipe');
        if (!row || !button.matches('.swipe_right') || Number(row.getAttribute('mesid')) !== ctx.chat.length - 1) return null;
        const message = ctx.chat.at(-1);
        if (!isNewSwipe(message, behaviorFor(ctx.chat.length - 1, message))) return null;
        return { chat: ctx.chat, chatId: ctx.chatId, message, id: message.swipe_id ?? 0, count: message.swipes?.length ?? 0 };
    }

    async function intercept(event, button) {
        if (getMode() === 'off' || replayButton === button) return;
        const snapshot = candidate(button);
        if (!snapshot) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (getMode() === 'block' || pending) return;
        pending = true;
        try {
            if (!await confirm() || getMode() !== 'confirm') return;
            const ctx = context();
            if (!ctx || !candidate(button) || !sameSwipe(snapshot, ctx.chat, ctx.chatId, 'regenerate')) return;
            replayButton = button;
            try { button.click(); } finally { replayButton = null; }
        } catch (error) {
            console.error('[SwipeGuard] 确认重抽失败', error);
        } finally {
            pending = false;
        }
    }
    return { intercept };
}
