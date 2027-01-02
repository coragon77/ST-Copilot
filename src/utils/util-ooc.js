const SCENE_DIRECTION_OPEN_RE = /^<scene-direction\s*>/i;
const SCENE_DIRECTION_TAG_RE = /<\/?scene-direction\s*>/gi;
const OOC_OPEN_RE = /^\[ooc:\s*/i;

/**
 * If text is wrapped in a single matching outer <scene-direction>...</scene-direction>
 * pair (no trailing content after the matching close tag), return the trimmed inner body;
 * otherwise return null.
 *
 * @param {string} text
 * @returns {string|null}
 */
export function stripOuterSceneDirectionTag(text) {
    const openMatch = text.match(SCENE_DIRECTION_OPEN_RE);
    if (!openMatch) return null;

    SCENE_DIRECTION_TAG_RE.lastIndex = openMatch[0].length;
    let depth = 1;
    let match;
    while ((match = SCENE_DIRECTION_TAG_RE.exec(text)) !== null) {
        if (match[0].startsWith('</')) {
            depth--;
            if (depth === 0) {
                if (match.index + match[0].length === text.length) {
                    return text.slice(openMatch[0].length, match.index).trim();
                }
                return null;
            }
        } else {
            depth++;
        }
    }
    return null;
}

/**
 * If text begins with [OOC:, strip the outer wrapper without breaking nested [brackets].
 * - When the opening '[' matches the final ']', strip both.
 * - When the opening '[' is unclosed (depth > 0 at end), strip only the leading "[OOC:" prefix.
 * - When the opening '[' closes before the end (e.g. "[OOC: a] [b]"), return null to avoid dangling ']'.
 *
 * @param {string} text
 * @returns {string|null}
 */
function stripOuterOocBracket(text) {
    const openMatch = text.match(OOC_OPEN_RE);
    if (!openMatch) return null;

    // Prefer a balanced outer <scene-direction>...</scene-direction> delimiter when present,
    // so unbalanced '[' or ']' inside the direction body never breaks idempotency.
    const candidate = text.endsWith(']')
        ? text.slice(openMatch[0].length, -1).trim()
        : text.slice(openMatch[0].length).trim();
    const withoutTag = stripOuterSceneDirectionTag(candidate);
    if (withoutTag !== null) return withoutTag;

    let depth = 0;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (ch === '[') {
            depth++;
        } else if (ch === ']') {
            depth--;
            if (depth === 0) {
                if (i === text.length - 1) {
                    return text.slice(openMatch[0].length, -1).trim();
                }
                return null;
            }
        }
    }
    return text.slice(openMatch[0].length).trim();
}

/**
 * Determine whether a fenced code block should render as an OOC scene-direction card.
 *
 * @param {string} lang
 * @param {string} code
 * @returns {boolean}
 */
export function isOocDirectionCodeBlock(lang, code) {
    const langLower = String(lang ?? '').toLowerCase();
    if (langLower === 'ooc' || langLower === 'scene-direction') return true;
    const trimmed = String(code ?? '').replace(/\r\n/g, '\n').trim();
    if (!trimmed) return false;
    if (OOC_OPEN_RE.test(trimmed)) return true;
    return stripOuterSceneDirectionTag(trimmed) !== null;
}

/**
 * Idempotently unwrap any outer [OOC: ...] and/or <scene-direction>...</scene-direction>
 * wrappers to extract the inner direction body. Preserves nested [brackets] inside the body.
 *
 * @param {string} raw
 * @returns {string}
 */
export function extractOocInnerBody(raw) {
    let body = String(raw ?? '').replace(/\r\n/g, '\n').trim();
    let changed = true;
    while (changed && body) {
        changed = false;
        const withoutOoc = stripOuterOocBracket(body);
        if (withoutOoc !== null) {
            body = withoutOoc;
            changed = true;
            continue;
        }
        const withoutTag = stripOuterSceneDirectionTag(body);
        if (withoutTag !== null) {
            body = withoutTag;
            changed = true;
        }
    }
    return body;
}

/**
 * Normalize any OOC / scene-direction block into the canonical format:
 * [OOC: <scene-direction>\n<innerBody>\n</scene-direction>]
 *
 * @param {string} raw
 * @returns {string}
 */
export function normalizeOocDirection(raw) {
    const innerBody = extractOocInnerBody(raw);
    if (!innerBody) return '';
    return `[OOC: <scene-direction>\n${innerBody}\n</scene-direction>]`;
}

/**
 * Build the single-line preview label for a collapsed OOC card from the first
 * non-empty line of the inner body (excluding wrapper tags).
 *
 * @param {string} raw
 * @param {number} [maxLen=70]
 * @returns {string}
 */
export function getOocPreview(raw, maxLen = 70) {
    const innerBody = extractOocInnerBody(raw);
    let preview = innerBody.split('\n').map(l => l.trim()).find(Boolean) || '';
    if (preview.length > maxLen) {
        preview = `${preview.slice(0, maxLen - 1).trimEnd()}…`;
    }
    return preview || 'Direction';
}

/**
 * Count whitespace-separated words in the inner direction body (excluding wrapper tags).
 *
 * @param {string} raw
 * @returns {number}
 */
export function countOocWords(raw) {
    const innerBody = extractOocInnerBody(raw);
    if (!innerBody) return 0;
    return innerBody.split(/\s+/).filter(Boolean).length;
}
