export const MODES = Object.freeze(['confirm', 'block', 'off']);

export function validMode(value) {
    return MODES.includes(value) ? value : 'confirm';
}

// The host only generates on an overswipe with regenerate behavior.
export function isNewSwipe(message, behavior) {
    if (!message || message.is_user || message.is_system || behavior !== 'regenerate') return false;
    if (message.extra?.swipeable === false || message.extra?.isSmallSys) return false;
    const length = Array.isArray(message.swipes) && message.swipes.length ? message.swipes.length : 1;
    const id = message.swipe_id ?? 0;
    return Number.isInteger(id) && id >= 0 && id === length - 1;
}

export function sameSwipe(snapshot, chat, chatId, behavior) {
    if (!snapshot || snapshot.chat !== chat || snapshot.chatId !== chatId || chat.at(-1) !== snapshot.message) return false;
    const message = snapshot.message;
    return (message.swipe_id ?? 0) === snapshot.id &&
        (message.swipes?.length ?? 0) === snapshot.count &&
        isNewSwipe(message, behavior);
}
