// Converts stray native function/tool calls (returned by models such as Gemini
// even when no native `tools` array was sent) into ST-Copilot's plain-text
// ```tool_call fenced JSON blocks so runToolRounds can execute them seamlessly,
// and provides plain-text follow-up hints / 1-shot recovery checks when a
// provider rejects a stray native call (e.g. malformed_function_call).

import { isToolErrorReason } from './util-stream-diag.js';

function parseToolInput(raw) {
    if (raw == null || raw === '') return {};
    if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed) return {};
    try {
        const parsed = JSON.parse(trimmed);
        return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : null;
    } catch (_) {
        return null;
    }
}

function collectCalls(obj) {
    if (!obj || typeof obj !== 'object') return [];
    const calls = [];
    const pushCall = (name, rawInput) => {
        if (typeof name !== 'string' || !name.trim()) return;
        const input = parseToolInput(rawInput);
        if (!input) return;
        calls.push({ name: name.trim(), input });
    };

    const sources = [obj, obj.original_response].filter(s => s && typeof s === 'object');
    for (const src of sources) {
        const openAiCalls = src.choices?.[0]?.message?.tool_calls || src.message?.tool_calls;
        if (Array.isArray(openAiCalls)) {
            for (const tc of openAiCalls) {
                const fn = tc?.function || tc;
                pushCall(fn?.name, fn?.arguments ?? fn?.input);
            }
            if (calls.length) return calls;
        }

        const geminiParts = src.candidates?.[0]?.content?.parts || src.responseContent?.parts;
        if (Array.isArray(geminiParts)) {
            for (const part of geminiParts) {
                if (part?.functionCall?.name) {
                    pushCall(part.functionCall.name, part.functionCall.args);
                }
            }
            if (calls.length) return calls;
        }

        if (Array.isArray(src.content)) {
            for (const block of src.content) {
                if (block?.type === 'tool_use' && block?.name) {
                    pushCall(block.name, block.input);
                }
            }
            if (calls.length) return calls;
        }
    }

    return calls;
}

export function extractNativeToolCallsAsBlocks(obj) {
    const calls = collectCalls(obj);
    if (!calls.length) return '';
    return calls
        .map(c => '```tool_call\n' + JSON.stringify({ name: c.name, input: c.input }) + '\n```')
        .join('\n\n');
}

export function shouldRetryToolError(result) {
    if (!result || result.interrupted) return false;
    if (typeof result.text === 'string' && result.text.trim()) return false;
    return isToolErrorReason(result.diag?.nativeFinishReason) || isToolErrorReason(result.diag?.finishReason);
}

export function buildToolFollowupHint(isLastRound) {
    return isLastRound
        ? 'This was the final tool round: further tool calls will NOT run. Do not emit any more tool calls or native function calls. Write your complete final answer in plain text now using the results above.'
        : 'CONTINUE your response using these results. Write your reply in plain text (and plain-text Markdown fenced blocks such as ```tool_call or ```chat-changes if needed). Do NOT emit native function/tool calls.';
}

export const FOLLOWUP_TOOL_ERROR_RETRY_NUDGE =
    'Your previous attempt failed with a provider malformed_function_call error because native function calling is disabled on this endpoint. Do NOT invoke native function/tool calls. Using the tool results already provided above, write your complete answer in plain text now (use plain-text Markdown fenced blocks only if an edit block is needed).';

export const INITIAL_TOOL_ERROR_RETRY_NUDGE =
    'Your previous attempt failed with a provider malformed_function_call error because native function calling is disabled on this endpoint. Do NOT invoke native function/tool calls. Reply in plain text now (if you need a tool, write ONLY a plain-text Markdown ```tool_call fenced JSON block).';
