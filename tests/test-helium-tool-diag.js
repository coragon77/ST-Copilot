import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    collectDiagnostics,
    diagnoseResponseText,
    explainEmptyReply,
    isBlockReason,
    isToolErrorReason,
} from '../src/utils/util-stream-diag.js';
import {
    extractNativeToolCallsAsBlocks,
    shouldRetryToolError,
    buildToolFollowupHint,
    FOLLOWUP_TOOL_ERROR_RETRY_NUDGE,
    INITIAL_TOOL_ERROR_RETRY_NUDGE,
} from '../src/utils/util-native-tools.js';

const HELIUM_MALFORMED_RESPONSE = {
    id: 'gen-1798886172-iU8yfbFVqDIZ9doPon2Z',
    object: 'chat.completion',
    created: 1798886172,
    model: 'google/gemini-helium',
    provider: 'Google',
    choices: [
        {
            index: 0,
            logprobs: null,
            finish_reason: 'error',
            native_finish_reason: 'malformed_function_call',
            error: {
                code: 500,
                message: 'Internal Server Error',
                metadata: { error_type: 'unmapped' },
            },
            message: {
                role: 'assistant',
                content: null,
                refusal: null,
                reasoning: '**Verifying her footwear details**\n\nChecking where Luzi left her shoes.',
            },
        },
    ],
};

test('collectDiagnostics captures OpenRouter provider, native_finish_reason, and choice error', () => {
    const diag = diagnoseResponseText(JSON.stringify(HELIUM_MALFORMED_RESPONSE));
    assert.equal(diag.provider, 'Google');
    assert.equal(diag.finishReason, 'error');
    assert.equal(diag.nativeFinishReason, 'malformed_function_call');
    assert.equal(diag.choiceError, 'Internal Server Error');
    assert.ok(diag.providerThoughtChars > 0);
});

test('explainEmptyReply reports malformed_function_call instead of blaming reasoning-only or content filter', () => {
    const diag = diagnoseResponseText(JSON.stringify(HELIUM_MALFORMED_RESPONSE));
    const msg = explainEmptyReply(diag);
    assert.ok(msg, 'expected explanation message');
    assert.match(msg, /malformed_function_call/i);
    assert.match(msg, /native function call/i);
    assert.match(msg, /Google/);
    assert.doesNotMatch(msg, /only produced reasoning/i);
    assert.doesNotMatch(msg, /content filter/i);
    assert.equal(isToolErrorReason('malformed_function_call'), true);
    assert.equal(isToolErrorReason('UNEXPECTED_TOOL_CALL'), true);
    assert.equal(isBlockReason('malformed_function_call'), false);
});

test('explainEmptyReply surfaces OpenRouter finish_reason=error with choiceError even when reasoning was produced', () => {
    const diag = collectDiagnostics({}, {
        provider: 'Google',
        choices: [{
            finish_reason: 'error',
            error: { code: 502, message: 'Upstream timeout' },
            message: { content: null, reasoning: 'Thinking about next turn...' },
        }],
    });
    const msg = explainEmptyReply(diag);
    assert.ok(msg);
    assert.match(msg, /Upstream timeout/);
    assert.match(msg, /Google/);
    assert.doesNotMatch(msg, /lower thinking effort/i);
});

test('explainEmptyReply treats native PROHIBITED_CONTENT behind finish_reason=error as content block', () => {
    const diag = collectDiagnostics({}, {
        provider: 'Google',
        choices: [{
            finish_reason: 'error',
            native_finish_reason: 'PROHIBITED_CONTENT',
            message: { content: null, reasoning: 'Thinking...' },
        }],
    });
    const msg = explainEmptyReply(diag);
    assert.ok(msg);
    assert.match(msg, /PROHIBITED_CONTENT/);
    assert.match(msg, /content filter or block/i);
});

test('explainEmptyReply still reports reasoning-only when finish_reason is normal stop', () => {
    const diag = collectDiagnostics({}, {
        choices: [{
            finish_reason: 'stop',
            message: { content: '', reasoning: 'Only thoughts here' },
        }],
    });
    const msg = explainEmptyReply(diag);
    assert.ok(msg);
    assert.match(msg, /only produced reasoning\/thinking/i);
});

test('extractNativeToolCallsAsBlocks rescues OpenAI/OpenRouter message.tool_calls', () => {
    const response = {
        choices: [{
            finish_reason: 'tool_calls',
            message: {
                role: 'assistant',
                content: null,
                tool_calls: [
                    {
                        id: 'call_1',
                        type: 'function',
                        function: {
                            name: 'whilom_tables',
                            arguments: '{"full_catalog":true}',
                        },
                    },
                    {
                        id: 'call_2',
                        type: 'function',
                        function: {
                            name: 'search_chat',
                            arguments: '{"queries":["shoes","slippers"]}',
                        },
                    },
                ],
            },
        }],
    };
    const blocks = extractNativeToolCallsAsBlocks(response);
    assert.equal(blocks, [
        '```tool_call\n{"name":"whilom_tables","input":{"full_catalog":true}}\n```',
        '```tool_call\n{"name":"search_chat","input":{"queries":["shoes","slippers"]}}\n```',
    ].join('\n\n'));
});

test('extractNativeToolCallsAsBlocks rescues Gemini functionCall parts and skips malformed JSON', () => {
    const gemini = {
        candidates: [{
            content: {
                parts: [
                    { thought: true, text: 'Let me check.' },
                    { functionCall: { name: 'get_chat_messages', args: { indices: [718, 719] } } },
                ],
            },
        }],
    };
    assert.equal(
        extractNativeToolCallsAsBlocks(gemini),
        '```tool_call\n{"name":"get_chat_messages","input":{"indices":[718,719]}}\n```',
    );

    const broken = {
        choices: [{
            message: {
                tool_calls: [{ function: { name: 'search_chat', arguments: '{not json' } }],
            },
        }],
    };
    assert.equal(extractNativeToolCallsAsBlocks(broken), '');
});

test('DEFAULT_TOOLS_PROMPT forbids native function calling and registers its promptHash', () => {
    const constantsSrc = fs.readFileSync(new URL('../src/constants.js', import.meta.url), 'utf8');
    const match = constantsSrc.match(/export const DEFAULT_TOOLS_PROMPT = `([\s\S]*?)`;/);
    assert.ok(match, 'DEFAULT_TOOLS_PROMPT not found');
    const promptText = match[1].replace(/\\`/g, '`');
    assert.match(promptText, /native function\/tool calling is NOT enabled/i);
    assert.match(promptText, /plain-text/i);

    const str = promptText.replace(/\s+/g, ' ').trim();
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
        const ch = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    const hash = (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
    assert.ok(constantsSrc.includes(`'${hash}'`), `Expected KNOWN_DEFAULT_PROMPT_HASHES to include new hash '${hash}'`);
});

test('shouldRetryToolError triggers only on empty reply with tool-error finish reason', () => {
    const malformedDiag = diagnoseResponseText(JSON.stringify(HELIUM_MALFORMED_RESPONSE));
    assert.equal(shouldRetryToolError({ text: '', reasoning: 'thoughts', diag: malformedDiag }), true);
    assert.equal(shouldRetryToolError({ text: '   ', reasoning: 'thoughts', diag: { nativeFinishReason: 'UNEXPECTED_TOOL_CALL' } }), true);
    assert.equal(shouldRetryToolError({ text: 'Actual reply', diag: malformedDiag }), false);
    assert.equal(shouldRetryToolError({ text: '', interrupted: true, diag: malformedDiag }), false);
    assert.equal(shouldRetryToolError({ text: '', diag: { finishReason: 'stop', providerThoughtChars: 500 } }), false);
    assert.equal(shouldRetryToolError({ text: '', diag: { finishReason: 'error', nativeFinishReason: 'PROHIBITED_CONTENT' } }), false);
    assert.equal(shouldRetryToolError({ text: '', diag: { finishReason: 'length' } }), false);
    assert.equal(shouldRetryToolError(null), false);
});

test('buildToolFollowupHint and retry nudges explicitly forbid native function calls', () => {
    const midHint = buildToolFollowupHint(false);
    const lastHint = buildToolFollowupHint(true);
    assert.match(midHint, /Do NOT emit native function\/tool calls/i);
    assert.match(midHint, /plain text/i);
    assert.match(lastHint, /native function calls/i);
    assert.match(lastHint, /final tool round/i);
    assert.match(FOLLOWUP_TOOL_ERROR_RETRY_NUDGE, /malformed_function_call/i);
    assert.match(FOLLOWUP_TOOL_ERROR_RETRY_NUDGE, /tool results already provided/i);
    assert.match(INITIAL_TOOL_ERROR_RETRY_NUDGE, /malformed_function_call/i);
    assert.match(INITIAL_TOOL_ERROR_RETRY_NUDGE, /tool_call/i);
});

