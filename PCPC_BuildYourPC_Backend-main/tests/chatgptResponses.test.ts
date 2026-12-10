// Responses API transport tests (Chapter 9 prompt 2), run against simulated
// SSE streams and error bodies.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    RESPONSES_URL,
    ResponsesInferenceError,
    listAccountModels,
    runResponsesInference,
} from '../src/integrations/chatgpt/responsesClient';
import { fakeFetch, jsonResponse, sseResponse } from './chatgptSimHarness';

const BASE = {
    accessToken: 'at_test',
    model: 'gpt-6.1-sol',
    timeoutMs: 2000,
};

const completedEvent = {
    type: 'response.completed',
    response: {
        output: [
            {
                content: [
                    { type: 'output_text', text: '{"status":"ready","requirements":{"budgetBani":300000}}' },
                ],
            },
        ],
    },
};

describe('runResponsesInference', () => {
    it('sends the documented request shape and resolves after response.completed', async () => {
        const { fetch, requests } = fakeFetch(() => sseResponse([
            { type: 'response.output_text.delta', delta: '{"status":' },
            { type: 'response.output_text.delta', delta: '"ready"}' },
            completedEvent,
        ]));

        const result = await runResponsesInference({
            ...BASE,
            instructions: 'Answer with JSON.',
            input: [{ role: 'user', content: 'Budget 3000 lei' }],
            fetchFn: fetch,
        });

        assert.equal(result.text, '{"status":"ready","requirements":{"budgetBani":300000}}');
        assert.equal(requests.length, 1);
        assert.equal(requests[0].url, RESPONSES_URL);
        assert.equal(requests[0].method, 'POST');
        assert.equal(requests[0].headers['authorization'], 'Bearer at_test');
        const body = JSON.parse(requests[0].body);
        assert.equal(body.model, 'gpt-6.1-sol');
        assert.equal(body.store, false);
        assert.equal(body.stream, true);
        assert.deepEqual(body.input, [{ role: 'user', content: 'Budget 3000 lei' }]);
        assert.equal(body.instructions, 'Answer with JSON.');
        assert.equal(body.temperature, undefined);
        assert.equal(body.max_output_tokens, undefined);
    });

    it('rejects a stream that ends without response.completed', async () => {
        const { fetch } = fakeFetch(() => sseResponse([
            { type: 'response.output_text.delta', delta: 'partial' },
        ]));

        await assert.rejects(
            runResponsesInference({ ...BASE, input: [{ role: 'user', content: 'hi' }], fetchFn: fetch }),
            (error: unknown) =>
                error instanceof ResponsesInferenceError &&
                error.kind === 'provider_error' &&
                error.message.includes('response.completed'),
        );
    });

    it('maps a usage-limit response.failed event to rate_limited', async () => {
        const { fetch } = fakeFetch(() => sseResponse([
            { type: 'response.output_text.delta', delta: 'partial' },
            { type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'plan usage limit reached' } } },
        ]));

        await assert.rejects(
            runResponsesInference({ ...BASE, input: [{ role: 'user', content: 'hi' }], fetchFn: fetch }),
            (error: unknown) =>
                error instanceof ResponsesInferenceError &&
                error.kind === 'rate_limited' &&
                error.code === 'subscription_sharing_usage_limit_exceeded',
        );
    });

    it('maps other structured stream failures to provider_error', async () => {
        const { fetch } = fakeFetch(() => sseResponse([
            { type: 'response.failed', response: { error: { code: 'subscription_sharing_user_not_eligible', message: 'not eligible' } } },
        ]));

        await assert.rejects(
            runResponsesInference({ ...BASE, input: [{ role: 'user', content: 'hi' }], fetchFn: fetch }),
            (error: unknown) =>
                error instanceof ResponsesInferenceError &&
                error.kind === 'provider_error' &&
                error.code === 'subscription_sharing_user_not_eligible',
        );
    });

    it('maps a pre-stream 429 admission failure to rate_limited', async () => {
        const { fetch } = fakeFetch(() => jsonResponse(429, { detail: 'slow down' }));

        await assert.rejects(
            runResponsesInference({ ...BASE, input: [{ role: 'user', content: 'hi' }], fetchFn: fetch }),
            (error: unknown) => error instanceof ResponsesInferenceError && error.kind === 'rate_limited',
        );
    });

    it('maps pre-stream 401 and 403 admission failures to provider_error', async () => {
        for (const status of [401, 403]) {
            const { fetch } = fakeFetch(() => jsonResponse(status, { detail: 'admission refused' }));
            await assert.rejects(
                runResponsesInference({ ...BASE, input: [{ role: 'user', content: 'hi' }], fetchFn: fetch }),
                (error: unknown) =>
                    error instanceof ResponsesInferenceError &&
                    error.kind === 'provider_error' &&
                    error.message.includes('admission refused'),
            );
        }
    });

    it('maps a timeout to the typed timeout failure', async () => {
        const hangingFetch = ((_input: unknown, init?: { signal?: AbortSignal }) =>
            new Promise<Response>((_, reject) => {
                init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
            })) as typeof fetch;

        await assert.rejects(
            runResponsesInference({
                ...BASE,
                timeoutMs: 50,
                input: [{ role: 'user', content: 'hi' }],
                fetchFn: hangingFetch,
            }),
            (error: unknown) => error instanceof ResponsesInferenceError && error.kind === 'timeout',
        );
    });
});

describe('listAccountModels', () => {
    it('returns the catalogued models with the same access token used for inference', async () => {
        const { fetch, requests } = fakeFetch(() => jsonResponse(200, {
            models: [
                { slug: 'gpt-6.1-sol', display_name: 'GPT-6.1', visibility: 'list' },
                { slug: 'gpt-5', display_name: 'GPT-5', visibility: 'hidden' },
            ],
        }));

        const models = await listAccountModels({ accessToken: 'at_test', fetchFn: fetch });

        assert.equal(models.length, 2);
        assert.equal(models[0].slug, 'gpt-6.1-sol');
        assert.equal(models[1].visibility, 'hidden');
        assert.equal(requests[0].headers['authorization'], 'Bearer at_test');
    });
});
