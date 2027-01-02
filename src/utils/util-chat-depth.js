/**
 * Count visible (non-is_system) messages strictly after chatIndex in chat,
 * matching SillyTavern's regex depth calculation (script.js / Summaryception).
 *
 * @param {Array<{is_system?: boolean}|null|undefined>} chat
 * @param {number} chatIndex
 * @returns {number}
 */
export function computeVisibleMessageDepth(chat, chatIndex) {
    if (!Array.isArray(chat) || typeof chatIndex !== 'number' || !Number.isInteger(chatIndex) || chatIndex < 0) {
        return 0;
    }
    let visibleAfter = 0;
    for (let i = chatIndex + 1; i < chat.length; i++) {
        if (!chat[i]?.is_system) {
            visibleAfter++;
        }
    }
    return visibleAfter;
}
