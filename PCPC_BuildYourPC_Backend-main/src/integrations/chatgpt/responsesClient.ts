// Public Responses API transport for ChatGPT plan usage (Chapter 9 prompt 2).
//
// Per the official models-and-inference guide, every HTTP inference request in
// this flow must set `store: false` and `stream: true`, must use the public
// `https://api.openai.com/v1/responses` endpoint (never ChatGPT backend-api
// routes), and is treated as successful only after the `response.completed`
// stream event. A usage-limit error can arrive as `response.failed` after
// streaming has begun, so structured stream errors are mapped too.
//
// The transport is provider plumbing: it knows nothing about intake prompts,
// the catalogue or the optimizer, and it never logs prompt text, model output
// or credentials.

import { OauthError } from './oauthClient';

export const RESPONSES_URL = 'https://api.openai.com/v1/responses';
export const MODELS_URL = 'https://api.openai.com/v1/models';

// Usage-limit codes documented under structured Responses errors.
const RATE_LIMIT_ERROR_CODES = new Set([
    'subscription_sharing_usage_limit_exceeded',
]);

export type InferenceFailureKind = 'timeout' | 'rate_limited' | 'provider_error';

export class ResponsesInferenceError extends Error {
    readonly kind: InferenceFailureKind;
    readonly code?: string;

    constructor(kind: InferenceFailureKind, message: string, code?: string) {
        super(message);
        this.name = new.target.name;
        this.kind = kind;
        this.code = code;
    }
}

export interface ResponseInputMessage {
    role: 'user';
    content: string;
}

export interface ResponsesCallOptions {
    accessToken: string;
    model: string;
    instructions?: string;
    input: ResponseInputMessage[];
    timeoutMs: number;
    fetchFn: typeof fetch;
}

interface StreamEvent {
    type: string;
    delta?: string;
    response?: {
        error?: { code?: string; message?: string } | null;
        output?: { content?: { type?: string; text?: string }[] }[];
    };
    code?: string;
    message?: string;
}

// Collects the final assistant text: deltas are accumulated, but the final
// text is also taken from the completed response when present, preferring the
// authoritative completed output.
function extractCompletedText(event: StreamEvent, accumulated: string): string {
    const output = event.response?.output;
    if (!Array.isArray(output)) return accumulated;
    const segments: string[] = [];
    for (const item of output) {
        for (const part of item.content ?? []) {
            if ((part.type === 'output_text' || part.type === undefined) && typeof part.text === 'string') {
                segments.push(part.text);
            }
        }
    }
    const joined = segments.join('');
    return joined !== '' ? joined : accumulated;
}

function mapPreStreamFailure(status: number, bodyText: string): ResponsesInferenceError {
    let code: string | undefined;
    let message = bodyText;
    try {
        const parsed = JSON.parse(bodyText) as Record<string, unknown>;
        if (typeof parsed.error === 'object' && parsed.error !== null) {
            const error = parsed.error as Record<string, unknown>;
            code = typeof error.code === 'string' ? error.code : undefined;
            message = typeof error.message === 'string' ? error.message : bodyText;
        } else if (typeof parsed.detail === 'string') {
            // Direct-route admission failures may use {"detail": "..."}.
            message = parsed.detail;
        }
    } catch {
        // keep raw body text as the message
    }
    if (status === 429 || (code !== undefined && RATE_LIMIT_ERROR_CODES.has(code))) {
        return new ResponsesInferenceError('rate_limited', 'the ChatGPT plan usage limit was reached', code);
    }
    return new ResponsesInferenceError(
        'provider_error',
        `the Responses API rejected the request (status ${status})${message ? `: ${message}` : ''}`,
        code,
    );
}

function mapStreamEventFailure(event: StreamEvent): ResponsesInferenceError | null {
    if (event.type === 'response.failed' || event.type === 'response.incomplete' || event.type === 'error') {
        const code = event.response?.error?.code ?? event.code;
        const message = event.response?.error?.message ?? event.message ?? event.type;
        if (code !== undefined && RATE_LIMIT_ERROR_CODES.has(code)) {
            return new ResponsesInferenceError('rate_limited', 'the ChatGPT plan usage limit was reached', code);
        }
        return new ResponsesInferenceError(
            'provider_error',
            `the Responses API reported ${event.type}${code ? ` (${code})` : ''}: ${message}`,
            code,
        );
    }
    return null;
}

// Runs one streaming inference and resolves with the completed assistant
// text. Throws ResponsesInferenceError with a typed kind for timeout,
// rate limiting and provider failure; never returns partial output as
// success.
export async function runResponsesInference(options: ResponsesCallOptions): Promise<{ text: string }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);
    try {
        let response: Response;
        try {
            response = await options.fetchFn(RESPONSES_URL, {
                method: 'POST',
                signal: controller.signal,
                headers: {
                    'Authorization': `Bearer ${options.accessToken}`,
                    'Content-Type': 'application/json',
                    'Accept': 'text/event-stream',
                },
                body: JSON.stringify({
                    model: options.model,
                    ...(options.instructions !== undefined ? { instructions: options.instructions } : {}),
                    input: options.input.map(message => ({
                        role: message.role,
                        content: message.content,
                    })),
                    store: false,
                    stream: true,
                }),
            });
        } catch (error) {
            if (controller.signal.aborted) {
                throw new ResponsesInferenceError('timeout', 'the Responses API request timed out');
            }
            throw new ResponsesInferenceError('provider_error', `the Responses API request failed: ${(error as Error).message}`);
        }

        if (!response.ok || !response.body) {
            const bodyText = await readErrorBody(response);
            throw mapPreStreamFailure(response.status, bodyText);
        }

        let accumulated = '';
        let completed = false;
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        try {
            for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true });
                let newlineIndex = buffer.indexOf('\n');
                while (newlineIndex >= 0) {
                    const line = buffer.slice(0, newlineIndex).trim();
                    buffer = buffer.slice(newlineIndex + 1);
                    newlineIndex = buffer.indexOf('\n');
                    if (!line.startsWith('data:')) continue;
                    const payload = line.slice('data:'.length).trim();
                    if (payload === '' || payload === '[DONE]') continue;
                    let event: StreamEvent;
                    try {
                        event = JSON.parse(payload) as StreamEvent;
                    } catch {
                        throw new ResponsesInferenceError('provider_error', 'the Responses stream carried an undecodable event');
                    }
                    const failure = mapStreamEventFailure(event);
                    if (failure) throw failure;
                    if (event.type === 'response.output_text.delta' && typeof event.delta === 'string') {
                        accumulated += event.delta;
                    }
                    if (event.type === 'response.completed') {
                        completed = true;
                        accumulated = extractCompletedText(event, accumulated);
                    }
                }
            }
        } catch (error) {
            if (controller.signal.aborted && !(error instanceof ResponsesInferenceError)) {
                throw new ResponsesInferenceError('timeout', 'the Responses API stream timed out');
            }
            throw error;
        }
        if (!completed) {
            throw new ResponsesInferenceError('provider_error', 'the Responses stream ended without response.completed');
        }
        return { text: accumulated };
    } finally {
        clearTimeout(timer);
    }
}

async function readErrorBody(response: Response): Promise<string> {
    try {
        const text = await response.text();
        return text.slice(0, 500);
    } catch {
        return '';
    }
}

export interface CataloguedModel {
    slug: string;
    displayName?: string;
    visibility?: string;
}

// Requests the account-specific model catalog with the same access token used
// for inference; the server's ordering is preserved.
export async function listAccountModels(options: {
    accessToken: string;
    fetchFn: typeof fetch;
}): Promise<CataloguedModel[]> {
    let response: Response;
    try {
        response = await options.fetchFn(MODELS_URL, {
            headers: { 'Authorization': `Bearer ${options.accessToken}` },
        });
    } catch (error) {
        throw new OauthError('network_error', `the model catalog request failed: ${(error as Error).message}`);
    }
    if (!response.ok) {
        throw new OauthError('network_error', `the model catalog request failed (status ${response.status})`);
    }
    let body: unknown;
    try {
        body = await response.json();
    } catch {
        throw new OauthError('network_error', 'the model catalog response is not valid JSON');
    }
    const models = (body as Record<string, unknown>).models;
    if (!Array.isArray(models)) {
        throw new OauthError('network_error', 'the model catalog response carries no models array');
    }
    return models.map((entry) => {
        const record = entry as Record<string, unknown>;
        return {
            slug: String(record.slug ?? ''),
            ...(typeof record.display_name === 'string' ? { displayName: record.display_name } : {}),
            ...(typeof record.visibility === 'string' ? { visibility: record.visibility } : {}),
        };
    });
}
