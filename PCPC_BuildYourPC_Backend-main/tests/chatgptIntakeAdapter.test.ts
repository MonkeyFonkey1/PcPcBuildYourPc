// ChatGPT intake adapter tests (Chapter 9 prompt 2): simulated OAuth plus a
// simulated Responses endpoint, over a temporary credential store.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { createChatGptConnectionManager } from '../src/integrations/chatgpt/connection';
import { createChatGptIntakeAdapter } from '../src/integrations/chatgpt/chatgptIntakeAdapter';
import { RESPONSES_URL } from '../src/integrations/chatgpt/responsesClient';
import {
    RecordedRequest,
    SIMULATED_ISSUED_CLIENT_ID,
    fakeFetch,
    finishSignIn,
    jsonResponse,
    makeIdentity,
    makeSignInHarness,
    sseResponse,
    withOpenAiDiscovery,
} from './chatgptSimHarness';

const REDIRECT_URI = 'http://127.0.0.1:1455/auth/callback';
const TOKEN_URL = 'https://auth.openai.com/api/accounts/oauth/token';

async function withTempStore(run: (credentialsPath: string) => Promise<void>): Promise<void> {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'pcpc-chatgpt-adapter-'));
    try {
        await run(path.join(directory, 'chatgpt-credentials.json'));
    } finally {
        await fs.rm(directory, { recursive: true, force: true });
    }
}

interface AdapterHarness {
    adapter: ReturnType<typeof createChatGptIntakeAdapter>;
    responsesRequests: RecordedRequest[];
}

// A connected manager (plan consent granted) plus a simulated Responses
// endpoint that records inference requests and plays a scripted response.
async function makeConnectedAdapter(options: {
    model?: string;
    respond: () => Response;
}): Promise<AdapterHarness> {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'pcpc-chatgpt-adapter-'));
    const credentialsPath = path.join(directory, 'chatgpt-credentials.json');
    const harness = makeSignInHarness(makeIdentity());
    const responsesRequests: RecordedRequest[] = [];
    const { fetch } = fakeFetch((request) => {
        if (request.url === RESPONSES_URL) {
            responsesRequests.push(request);
            return options.respond();
        }
        // Token, discovery and JWKS requests go through the sign-in harness.
        return harness.fetchFn(request.url, {
            method: request.method,
            headers: request.headers,
            ...(request.body !== '' ? { body: request.body } : {}),
        }) as unknown as Response;
    });
    const manager = createChatGptConnectionManager({
        credentialsPath,
        redirectUri: REDIRECT_URI,
        fetchFn: fetch,
    });
    await finishSignIn(manager, harness);
    const adapter = createChatGptIntakeAdapter({
        connectionManager: manager,
        ...(options.model !== undefined ? { model: options.model } : {}),
        timeoutMs: 5000,
        fetchFn: fetch,
    });
    return { adapter, responsesRequests };
}

describe('adapter availability', () => {
    it('reports unavailable when no model is configured', async () => {
        await withTempStore(async (credentialsPath) => {
            const { fetch } = fakeFetch(() => jsonResponse(404, {}));
            const manager = createChatGptConnectionManager({ credentialsPath, redirectUri: REDIRECT_URI, fetchFn: fetch });
            const adapter = createChatGptIntakeAdapter({ connectionManager: manager, timeoutMs: 1000, fetchFn: fetch });

            const availability = await adapter.getAvailability();
            assert.equal(availability.available, false);
            assert.match(availability.message!, /no ChatGPT model is set/i);
        });
    });

    it('reports unavailable when no connection exists', async () => {
        await withTempStore(async (credentialsPath) => {
            const { fetch } = fakeFetch(() => jsonResponse(404, {}));
            const manager = createChatGptConnectionManager({ credentialsPath, redirectUri: REDIRECT_URI, fetchFn: fetch });
            const adapter = createChatGptIntakeAdapter({ connectionManager: manager, model: 'gpt-6.1-sol', timeoutMs: 1000, fetchFn: fetch });

            const availability = await adapter.getAvailability();
            assert.equal(availability.available, false);
            assert.match(availability.message!, /sign in with chatgpt/i);
        });
    });

    it('reports unavailable with a consent message when plan usage was declined', async () => {
        await withTempStore(async (credentialsPath) => {
            const harness = makeSignInHarness(makeIdentity());
            const manager = createChatGptConnectionManager({ credentialsPath, redirectUri: REDIRECT_URI, fetchFn: harness.fetchFn });
            // Sign-in only: the token response grants no plan-usage scope.
            await finishSignIn(manager, harness, 'openid profile email');
            const adapter = createChatGptIntakeAdapter({ connectionManager: manager, model: 'gpt-6.1-sol', timeoutMs: 1000, fetchFn: harness.fetchFn });

            const availability = await adapter.getAvailability();
            assert.equal(availability.available, false);
            assert.match(availability.message!, /plan usage permission/i);
        });
    });
});

describe('adapter inference', () => {
    it('sends the minimum intake payload with structured-output instructions and returns raw output', async () => {
        const { adapter, responsesRequests } = await makeConnectedAdapter({
            model: 'gpt-6.1-sol',
            respond: () => sseResponse([
                { type: 'response.output_text.delta', delta: '{"status":"ready"}' },
                { type: 'response.completed', response: { output: [{ content: [{ type: 'output_text', text: '{"status":"ready"}' }] }] } },
            ]),
        });

        const result = await adapter.runIntake({
            message: 'Gaming PC, about 3000 lei',
            confirmed: { profile: 'gaming' },
            answers: ['Mostly singleplayer'],
        });

        assert.deepEqual(result, { kind: 'raw_output', text: '{"status":"ready"}' });
        assert.equal(responsesRequests.length, 1);
        const request = responsesRequests[0];
        assert.equal(request.headers['authorization'], 'Bearer at_new');
        const body = JSON.parse(request.body);
        assert.equal(body.model, 'gpt-6.1-sol');
        assert.equal(body.store, false);
        assert.equal(body.stream, true);
        assert.equal(body.input.length, 1);
        assert.equal(body.input[0].role, 'user');
        const content: string = body.input[0].content;
        assert.ok(content.includes('Gaming PC, about 3000 lei'));
        assert.ok(content.includes('profile: gaming'));
        assert.ok(content.includes('Mostly singleplayer'));
        // No catalogue data and no system-role input item are ever sent.
        assert.ok(!request.body.includes('componentId'));
        assert.ok(!request.body.includes('"role":"system"'));
    });

    it('maps a usage-limit response to the typed rate_limited failure', async () => {
        const { adapter } = await makeConnectedAdapter({
            model: 'gpt-6.1-sol',
            respond: () => sseResponse([
                { type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'limit reached' } } },
            ]),
        });

        const result = await adapter.runIntake({ message: 'budget 3000 lei' });
        assert.deepEqual(result, {
            kind: 'failure',
            reason: 'rate_limited',
            message: 'The ChatGPT plan usage limit was reached.',
        });
    });

    it('maps a pre-stream 503 admission failure to provider_error', async () => {
        const { adapter } = await makeConnectedAdapter({
            model: 'gpt-6.1-sol',
            respond: () => jsonResponse(503, { detail: 'routing unavailable' }),
        });

        const result = await adapter.runIntake({ message: 'budget 3000 lei' });
        assert.equal(result.kind, 'failure');
        if (result.kind === 'failure') {
            assert.equal(result.reason, 'provider_error');
            assert.doesNotMatch(result.message, /routing unavailable/);
        }
    });

    it('reports unavailable when the connection needs reauthorization', async () => {
        await withTempStore(async (credentialsPath) => {
            const identity = makeIdentity();
            const harness = makeSignInHarness(identity);
            const responsesRequests: RecordedRequest[] = [];
            let signedIn = false;
            const { fetch } = fakeFetch(withOpenAiDiscovery(identity, (request) => {
                if (request.url === RESPONSES_URL) {
                    responsesRequests.push(request);
                    return sseResponse([{ type: 'response.completed', response: { output: [] } }]);
                }
                if (request.url === TOKEN_URL) {
                    if (signedIn) {
                        // The stored refresh token has been revoked.
                        return jsonResponse(400, { error: 'invalid_grant', error_description: 'revoked' });
                    }
                    return harness.fetchFn(request.url, {
                        method: request.method,
                        headers: request.headers,
                        body: request.body,
                    }) as unknown as Response;
                }
                return harness.fetchFn(request.url) as unknown as Response;
            }));
            const connectedManager = createChatGptConnectionManager({
                credentialsPath,
                redirectUri: REDIRECT_URI,
                fetchFn: fetch,
                now: () => new Date(Date.now() - 1000),
            });
            await finishSignIn(connectedManager, harness);
            signedIn = true;
            // A later use finds the access token expired and the refresh
            // token revoked, so the adapter must ask for reconnection.
            const staleManager = createChatGptConnectionManager({
                credentialsPath,
                redirectUri: REDIRECT_URI,
                fetchFn: fetch,
                now: () => new Date(Date.now() + 7200 * 1000),
            });
            const adapter = createChatGptIntakeAdapter({
                connectionManager: staleManager,
                model: 'gpt-6.1-sol',
                timeoutMs: 5000,
                fetchFn: fetch,
            });

            const availability = await adapter.getAvailability();
            assert.equal(availability.available, true);
            const result = await adapter.runIntake({ message: 'budget 3000 lei' });
            assert.equal(result.kind, 'unavailable');
            if (result.kind === 'unavailable') {
                assert.match(result.message, /expired or was revoked/i);
            }
            assert.equal(responsesRequests.length, 0);
        });
    });
});
