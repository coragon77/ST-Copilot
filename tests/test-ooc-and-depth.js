import test from 'node:test';
import assert from 'node:assert/strict';
import {
    isOocDirectionCodeBlock,
    extractOocInnerBody,
    normalizeOocDirection,
    getOocPreview,
    countOocWords,
} from '../src/utils/util-ooc.js';
import { computeVisibleMessageDepth } from '../src/utils/util-chat-depth.js';

const CANONICAL = (body) => `[OOC: <scene-direction>\n${body}\n</scene-direction>]`;

test('isOocDirectionCodeBlock detects ooc, scene-direction, [OOC:...], and bare <scene-direction> blocks', () => {
    assert.equal(isOocDirectionCodeBlock('ooc', 'Slow the pacing.'), true);
    assert.equal(isOocDirectionCodeBlock('OOC', 'Slow the pacing.'), true);
    assert.equal(isOocDirectionCodeBlock('scene-direction', 'Slow the pacing.'), true);
    assert.equal(isOocDirectionCodeBlock('SCENE-DIRECTION', 'Slow the pacing.'), true);
    assert.equal(isOocDirectionCodeBlock('', '[OOC: Slow the pacing.]'), true);
    assert.equal(isOocDirectionCodeBlock('text', '[ooc: Slow the pacing.]'), true);
    assert.equal(isOocDirectionCodeBlock('', '<scene-direction>\nSlow the pacing.\n</scene-direction>'), true);
    assert.equal(isOocDirectionCodeBlock('xml', '<SCENE-DIRECTION>Slow the pacing.</SCENE-DIRECTION>'), true);

    assert.equal(isOocDirectionCodeBlock('js', 'const x = 1;'), false);
    assert.equal(isOocDirectionCodeBlock('', 'Just some text.'), false);
    assert.equal(isOocDirectionCodeBlock('', '<scene-direction> tag documentation'), false);
    assert.equal(isOocDirectionCodeBlock('', '<scene-direction>a</scene-direction>\n<scene-direction>b</scene-direction>'), false);
});

test('normalizeOocDirection wraps plain, [OOC:...], and bare <scene-direction> idempotently', () => {
    const inner = 'Keep the tension tight.';
    const expected = CANONICAL(inner);

    assert.equal(normalizeOocDirection(inner), expected);
    assert.equal(normalizeOocDirection(`[OOC: ${inner}]`), expected);
    assert.equal(normalizeOocDirection(`[ooc:\n  ${inner}\n]`), expected);
    assert.equal(normalizeOocDirection(`<scene-direction>\n${inner}\n</scene-direction>`), expected);
    assert.equal(normalizeOocDirection(expected), expected);
    assert.equal(normalizeOocDirection(`<scene-direction>\n[OOC: ${inner}]\n</scene-direction>`), expected);
    assert.equal(
        normalizeOocDirection(`[OOC: <scene-direction>\r\n[OOC: <scene-direction>\r\n  ${inner}  \r\n</scene-direction>]\r\n</scene-direction>]`),
        expected,
    );
});

test('extractOocInnerBody and normalizeOocDirection preserve nested [STOP AND WAIT] brackets', () => {
    const inner = 'Pause at the doorway.\n\n[STOP AND WAIT] before revealing the letter.';
    const expected = CANONICAL(inner);

    assert.equal(extractOocInnerBody(`[OOC: ${inner}]`), inner);
    assert.equal(normalizeOocDirection(`[OOC: ${inner}]`), expected);
    assert.equal(normalizeOocDirection(expected), expected);

    // Unclosed outer [OOC: with inner bracketed directive must keep the inner closing bracket intact.
    const unclosed = '[OOC: Pause at the doorway.\n\n[STOP AND WAIT]';
    assert.equal(extractOocInnerBody(unclosed), 'Pause at the doorway.\n\n[STOP AND WAIT]');
    assert.equal(normalizeOocDirection(unclosed), CANONICAL('Pause at the doorway.\n\n[STOP AND WAIT]'));

    // Closing bracket before end of string must not be stripped into a dangling ']'.
    const siblingBrackets = '[OOC: first note] [second note]';
    assert.equal(extractOocInnerBody(siblingBrackets), siblingBrackets);
    assert.equal(normalizeOocDirection(siblingBrackets), CANONICAL(siblingBrackets));

    // Unbalanced '[' or ']' inside a <scene-direction>...</scene-direction> wrapper stays idempotent.
    const unbalancedOpen = 'Body with unbalanced [bracket';
    const canonicalOpen = CANONICAL(unbalancedOpen);
    assert.equal(extractOocInnerBody(canonicalOpen), unbalancedOpen);
    assert.equal(normalizeOocDirection(canonicalOpen), canonicalOpen);
    assert.equal(getOocPreview(canonicalOpen), unbalancedOpen);
    assert.equal(countOocWords(canonicalOpen), 4);

    const unbalancedClose = 'Body with stray ] bracket';
    const canonicalClose = CANONICAL(unbalancedClose);
    assert.equal(extractOocInnerBody(canonicalClose), unbalancedClose);
    assert.equal(normalizeOocDirection(canonicalClose), canonicalClose);
    assert.equal(getOocPreview(canonicalClose), unbalancedClose);
    assert.equal(countOocWords(canonicalClose), 5);

    // Double-wrapped canonical with unbalanced ']' still unwraps cleanly.
    const doubleWrappedClose = CANONICAL(canonicalClose);
    assert.equal(normalizeOocDirection(doubleWrappedClose), canonicalClose);
});

test('normalizeOocDirection returns empty string for empty or wrapper-only input', () => {
    assert.equal(normalizeOocDirection(''), '');
    assert.equal(normalizeOocDirection('   \n  '), '');
    assert.equal(normalizeOocDirection('[OOC: ]'), '');
    assert.equal(normalizeOocDirection('[OOC: <scene-direction>\n\n</scene-direction>]'), '');
    assert.equal(countOocWords('[OOC: <scene-direction>\n\n</scene-direction>]'), 0);
});

test('getOocPreview and countOocWords ignore wrapper tags and use inner body only', () => {
    const input = '[OOC: <scene-direction>\n\n  Hold on the lantern flicker.\n\n[STOP AND WAIT] for her reply.\n</scene-direction>]';
    assert.equal(getOocPreview(input), 'Hold on the lantern flicker.');
    assert.doesNotMatch(getOocPreview(input), /scene-direction|\[OOC:/i);
    // "Hold on the lantern flicker. [STOP AND WAIT] for her reply." = 11 words
    assert.equal(countOocWords(input), 11);
    assert.equal(countOocWords('Hold on the lantern flicker.\n\n[STOP AND WAIT] for her reply.'), 11);

    const longLine = 'A'.repeat(90);
    assert.equal(getOocPreview(`[OOC: <scene-direction>\n${longLine}\n</scene-direction>]`), `${'A'.repeat(69)}…`);
    assert.equal(getOocPreview('[OOC: <scene-direction>\n</scene-direction>]'), 'Direction');
});

test('computeVisibleMessageDepth counts only non-is_system messages strictly after chatIndex', () => {
    // No hidden messages: matches length - index - 1
    const plain = [{ mes: 'a' }, { mes: 'b' }, { mes: 'c' }, { mes: 'd' }];
    assert.equal(computeVisibleMessageDepth(plain, 3), 0);
    assert.equal(computeVisibleMessageDepth(plain, 2), 1);
    assert.equal(computeVisibleMessageDepth(plain, 1), 2);
    assert.equal(computeVisibleMessageDepth(plain, 0), 3);

    // Leading hidden messages: do not affect depth of visible messages after them
    const leadingHidden = [
        { mes: 'h0', is_system: true },
        { mes: 'h1', is_system: true },
        { mes: 'v2' },
        { mes: 'v3' },
    ];
    assert.equal(computeVisibleMessageDepth(leadingHidden, 3), 0);
    assert.equal(computeVisibleMessageDepth(leadingHidden, 2), 1);
    assert.equal(computeVisibleMessageDepth(leadingHidden, 1), 2);
    assert.equal(computeVisibleMessageDepth(leadingHidden, 0), 2);

    // Mid-chat hidden messages (e.g. /hide or StoryArc rejection): no minDepth drift
    const midHidden = [
        { mes: 'v0' },
        { mes: 'h1', is_system: true },
        { mes: 'h2', is_system: true },
        { mes: 'v3' },
        { mes: 'v4' },
        { mes: 'h5', is_system: true },
    ];
    assert.equal(computeVisibleMessageDepth(midHidden, 5), 0);
    assert.equal(computeVisibleMessageDepth(midHidden, 4), 0);
    assert.equal(computeVisibleMessageDepth(midHidden, 3), 1);
    assert.equal(computeVisibleMessageDepth(midHidden, 2), 2);
    assert.equal(computeVisibleMessageDepth(midHidden, 1), 2);
    assert.equal(computeVisibleMessageDepth(midHidden, 0), 2);

    // Edge cases
    assert.equal(computeVisibleMessageDepth(null, 0), 0);
    assert.equal(computeVisibleMessageDepth([], 0), 0);
    assert.equal(computeVisibleMessageDepth(plain, -1), 0);
    assert.equal(computeVisibleMessageDepth(plain, 10), 0);
    assert.equal(computeVisibleMessageDepth([{}, null, { is_system: false }], 0), 2);
});
