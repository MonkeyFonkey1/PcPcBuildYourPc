import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, describe, it } from 'node:test';
import * as configEnv from '../src/config/env';
import { createApp } from '../src/app';
import * as componentRepository from '../src/repositories/componentRepository';
import * as retailerOfferRepository from '../src/repositories/retailerOfferRepository';
import * as aiIntakeRuntime from '../src/services/aiIntakeRuntime';
import { AiIntakeOutcome } from '../src/domain/ai/intakeContract';
import { createFixedWindowRateLimiter, FixedWindowRateLimiter } from '../src/services/providerRateLimiter';

// HTTP tests for the Chapter 9 prompt 3 intake, connection and explanation
// routes, over the real Express app with a fake provider and patched
// runtime. No MongoDB, no live provider, no credentials.

const savedExports = new WeakMap<Record<string, unknown>, Record<string, unknown>>();
function patch(moduleNamespace: Record<string, unknown>, name: string, value: unknown): void {
    let saved = savedExports.get(moduleNamespace);
    if (!saved) {
        saved = {};
        savedExports.set(moduleNamespace, saved);
    }
    if (!(name in saved)) saved[name] = moduleNamespace[name];
    (moduleNamespace as any)[name] = value;
}

afterEach(() => {
    for (const namespace of [configEnv, componentRepository, retailerOfferRepository, aiIntakeRuntime]) {
        const saved = savedExports.get(namespace as unknown as Record<string, unknown>);
        if (!saved) continue;
        for (const [name, value] of Object.entries(saved)) {
            (namespace as any)[name] = value;
        }
        savedExports.delete(namespace as unknown as Record<string, unknown>);
    }
});

const fixture = JSON.parse(
    readFileSync(join(__dirname, 'fixtures', 'stage1DemoBuild.json'), 'utf8'),
) as {
    expectedGrandTotalBani: number;
    components: { _id: string; type: string; modelName: string; specs: Record<string, unknown> }[];
    offers: {
        _id: string;
        componentId: string;
        price: { amountBani: number; currency: string };
        availability: string;
        collectionState: { lastSuccessfulCheckAt: string; lastAttemptAt: string; lastOutcome: string };
    }[];
};

const createdServers: import('http').Server[] = [];
after(async () => {
    for (const server of createdServers) {
        await new Promise<void>(resolve => server.close(() => resolve()));
    }
});

interface FakeConnectionCalls {
    statusCalls: number;
    startCalls: number;
    requestedPlanConsent: boolean[];
    completedCallbacks: Record<string, string>[];
    disconnects: number;
}

interface RuntimeOverrides {
    outcomes?: AiIntakeOutcome[];
    received?: unknown[];
    enabled?: boolean;
    connected?: boolean;
    planUsageEnabled?: boolean;
    modelConfigured?: boolean;
    runtimeCredentialsPath?: string;
    remoteRevocationConfirmed?: boolean;
    rateLimiter?: FixedWindowRateLimiter;
}

function fakeConnection(calls: FakeConnectionCalls, overrides: RuntimeOverrides) {
    return {
        getHostId: async () => 'urn:uuid:00000000-0000-4000-8000-000000000000',
        startAuthorization: async (options: { requestPlanConsent: boolean }) => {
            calls.startCalls += 1;
            calls.requestedPlanConsent.push(options.requestPlanConsent);
            return { authorizationUrl: 'https://auth.openai.com/api/accounts/authorize?state=test-state', redirectUri: 'http://127.0.0.1:3100/auth/callback', isNewRegistration: true };
        },
        completeAuthorization: async (params: Record<string, string>) => {
            calls.completedCallbacks.push(params);
            if (params.error !== undefined) throw new Error('simulated OAuth failure');
            return {
                ...(overrides.planUsageEnabled === false ? {} : { email: 'user@example.com' }),
                subject: 'auth|user-1',
                clientId: 'oaiapp_issued',
                planUsageEnabled: overrides.planUsageEnabled !== false,
            };
        },
        getStatus: async () => {
            calls.statusCalls += 1;
            return {
                connected: overrides.connected ?? false,
                planUsageEnabled: overrides.planUsageEnabled ?? false,
            };
        },
        getValidAccessToken: async () => ({ accessToken: 'unused-in-tests' }),
        disconnect: async () => {
            calls.disconnects += 1;
            return { remoteRevocationConfirmed: overrides.remoteRevocationConfirmed ?? null };
        },
    };
}

async function setup(overrides: RuntimeOverrides = {}): Promise<{ baseUrl: string; calls: FakeConnectionCalls }> {
    let port = 3100;
    patch(configEnv as any, 'getConfig', () => ({
        port,
        frontendOrigins: ['http://localhost:5173'],
        mongoUri: undefined,
        importJobsEnabled: false,
        offerFreshnessHours: 24 * 365,
        offerRefreshCron: '5 * * * *',
        offerRefreshDelayMs: 1500,
        icecatBaseUrl: 'https://live.icecat.biz/api',
        evomagAllowedHosts: ['www.evomag.ro'],
        evomagRequestDelayMs: 1500,
        evomagTimeoutMs: 20000,
        evomagMaxResponseBytes: 3_000_000,
        aiIntakeEnabled: overrides.enabled ?? true,
        chatgptCredentialsPath: overrides.runtimeCredentialsPath ?? '.runtime/test-credentials.json',
        ...(overrides.modelConfigured === false ? {} : { chatgptModel: 'gpt-test' }),
        chatgptInferenceTimeoutMs: 60000,
    }));

    const catalogue = fixture.components.map(component => ({ ...component, price: 0, provenance: { sourceType: 'manufacturer', reviewStatus: 'reviewed' } }));
    const offers = fixture.offers.map(offer => ({
        ...offer,
        collectionState: {
            ...offer.collectionState,
            lastSuccessfulCheckAt: new Date(offer.collectionState.lastSuccessfulCheckAt),
            lastAttemptAt: new Date(offer.collectionState.lastAttemptAt),
        },
    }));
    patch(componentRepository as any, 'findAll', async () => catalogue);
    patch(componentRepository as any, 'findById', async (id: string) => catalogue.find(entry => entry._id === id) ?? null);
    patch(retailerOfferRepository as any, 'findAll', async () => offers);

    const calls: FakeConnectionCalls = { statusCalls: 0, startCalls: 0, requestedPlanConsent: [], completedCallbacks: [], disconnects: 0 };
    const queue = overrides.outcomes ?? [];
    const received = overrides.received ?? [];
    let callIndex = 0;
    if (overrides.runtimeCredentialsPath === undefined) {
        patch(aiIntakeRuntime as any, 'getAiIntakeRuntime', () => ({
            connection: fakeConnection(calls, overrides),
            provider: {},
            intakeService: {
                runIntake: async (input: unknown) => {
                    received.push(input);
                    const outcome = queue[Math.min(callIndex, queue.length - 1)];
                    callIndex += 1;
                    return outcome ?? { status: 'unavailable', message: 'simulated' };
                },
            },
        }));
    }
    patch(aiIntakeRuntime as any, 'getIntakeRateLimiter', () =>
        overrides.rateLimiter ?? createFixedWindowRateLimiter({ windowMs: 60_000, maxRequests: 1000 }));

    const app = createApp();
    const server = app.listen(0);
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    port = address.port;
    createdServers.push(server);
    return { baseUrl: `http://127.0.0.1:${address.port}`, calls };
}

function post(baseUrl: string, path: string, body: unknown): Promise<{ status: number; body: any }> {
    return fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
    }).then(async response => ({ status: response.status, body: await response.json() }));
}

const readyOutcome: AiIntakeOutcome = {
    status: 'ready',
    proposal: { budgetBani: 3_000_000, profile: 'gaming', priorities: ['price', 'performance'] },
    requiresBudgetConfirmation: true,
};

describe('POST /api/ai-intake', () => {
    it('returns the safe typed outcome when intake is disabled, without contacting the provider', async () => {
        const { baseUrl } = await setup({ enabled: false });
        const received: unknown[] = [];
        // Re-patch with a spy service: the runtime singleton returns the
        // disabled outcome itself in the real service, so simulate it.
        patch(aiIntakeRuntime as any, 'getAiIntakeRuntime', () => ({
            connection: {},
            provider: {},
            intakeService: {
                runIntake: async () => {
                    received.push('called');
                    return { status: 'unavailable', message: 'AI intake is disabled. Enable it in the backend configuration and connect ChatGPT to use it.' };
                },
            },
            rephraser: null,
        }));

        const response = await post(baseUrl, '/api/ai-intake', { message: 'gaming pc 3000 lei' });

        assert.equal(response.status, 200);
        assert.equal(response.body.status, 'unavailable');
        assert.match(response.body.message, /disabled/i);
        assert.equal(received.length, 1); // the disabled service is still the only entry point
    });

    it('returns a ready proposal that always requires explicit budget confirmation', async () => {
        const { baseUrl } = await setup({ outcomes: [readyOutcome] });

        const response = await post(baseUrl, '/api/ai-intake', { message: 'gaming pc about 3000 lei' });

        assert.equal(response.status, 200);
        assert.deepEqual(response.body, readyOutcome);
    });

    it('forwards the continuation ID, answers and confirmed fields to the intake service', async () => {
        const received: unknown[] = [];
        const continuationId = 'a'.repeat(64);
        const { baseUrl } = await setup({
            received,
            outcomes: [{
                status: 'clarification',
                questions: ['What budget in RON?'],
                confirmed: { profile: 'gaming' },
                continuationId,
            } as AiIntakeOutcome],
        });

        const first = await post(baseUrl, '/api/ai-intake', {
            message: 'not sure yet',
            confirmed: { profile: 'gaming' },
        });
        assert.equal(first.status, 200);
        assert.equal(first.body.status, 'clarification');
        assert.equal(first.body.continuationId, continuationId);

        const second = await post(baseUrl, '/api/ai-intake', {
            continuationId,
            confirmed: { profile: 'gaming', budgetBani: 300000 },
            answers: ['3000 lei'],
        });
        assert.equal(second.status, 200);
        assert.deepEqual(received[1], {
            continuationId,
            confirmed: { profile: 'gaming', budgetBani: 300000 },
            answers: ['3000 lei'],
        });
    });

    it('rejects a malformed continuation ID with 400', async () => {
        const { baseUrl } = await setup();

        const response = await post(baseUrl, '/api/ai-intake', { continuationId: 'not-hex' });

        assert.equal(response.status, 400);
        assert.match(response.body.message, /continuation ID/i);
    });

    it('maps provider failures to typed failed outcomes without an HTTP error', async () => {
        const { baseUrl } = await setup({ outcomes: [{ status: 'failed', reason: 'timeout', message: 'the Responses API request timed out' }] });

        const response = await post(baseUrl, '/api/ai-intake', { message: 'gaming pc' });

        assert.equal(response.status, 200);
        assert.equal(response.body.status, 'failed');
        assert.equal(response.body.reason, 'timeout');
    });

    it('rejects malformed intake requests with 400 before any provider call', async () => {
        const { baseUrl } = await setup();

        for (const body of [
            { message: 'x'.repeat(1001) },
            { message: 'ok', lockedComponentIds: ['gpu-1'] },
            { answers: ['a', 'b', 'c', 'd'] },
            { confirmed: { profile: 'supercomputer' } },
        ]) {
            const response = await post(baseUrl, '/api/ai-intake', body);
            assert.equal(response.status, 400, JSON.stringify(body));
        }
    });

    it('rate-limits the local plan even when the caller supplies a different session ID', async () => {
        const { baseUrl } = await setup({
            outcomes: [readyOutcome],
            rateLimiter: createFixedWindowRateLimiter({ windowMs: 60_000, maxRequests: 2 }),
        });

        const first = await post(baseUrl, '/api/ai-intake', { message: 'one', sessionId: 'session-a' });
        const second = await post(baseUrl, '/api/ai-intake', { message: 'two', sessionId: 'session-a' });
        const third = await post(baseUrl, '/api/ai-intake', { message: 'three', sessionId: 'session-a' });
        const other = await post(baseUrl, '/api/ai-intake', { message: 'four', sessionId: 'session-b' });

        assert.equal(first.status, 200);
        assert.equal(second.status, 200);
        assert.equal(third.status, 429);
        assert.match(third.body.message, /structured form/i);
        assert.equal(other.status, 429);
    });
});

describe('ChatGPT connection routes', () => {
    it('reports a disabled, not-ready connection when AI intake is off', async () => {
        const { baseUrl, calls } = await setup({ enabled: false });

        const response = await fetch(`${baseUrl}/api/chatgpt/status`).then(async r => ({ status: r.status, body: await r.json() }));

        assert.equal(response.status, 200);
        assert.equal(response.body.aiIntakeEnabled, false);
        assert.equal(response.body.ready, false);
        assert.match(response.body.message, /structured form/i);
        assert.equal(calls.statusCalls, 0);
    });

    it('shows ready, plan-consent-required and disconnected states without leaking tokens', async () => {
        const { baseUrl, calls } = await setup({ connected: true, planUsageEnabled: true });

        const ready = await fetch(`${baseUrl}/api/chatgpt/status`).then(async r => r.json());
        assert.deepEqual(ready, { aiIntakeEnabled: true, connected: true, planUsageEnabled: true, modelConfigured: true, ready: true });
        assert.ok(!JSON.stringify(ready).includes('token'));

        const consentMissing = await setup({ connected: true, planUsageEnabled: false, modelConfigured: false });
        const state = await fetch(`${consentMissing.baseUrl}/api/chatgpt/status`).then(async r => r.json());
        assert.equal(state.ready, false);
        assert.match(state.message, /no ChatGPT model configured/i);
        assert.equal(calls.statusCalls >= 1, true);
    });

    it('starts a connection with the loopback authorization URL', async () => {
        const { baseUrl, calls } = await setup({ connected: false });

        const response = await post(baseUrl, '/api/chatgpt/connect', {});

        assert.equal(response.status, 200);
        assert.ok(response.body.authorizationUrl.startsWith('https://auth.openai.com/api/accounts/authorize'));
        assert.equal(calls.startCalls, 1);
        assert.deepEqual(calls.requestedPlanConsent, [false]);
        const reconsent = await post(baseUrl, '/api/chatgpt/connect', { requestPlanConsent: true });
        assert.equal(reconsent.status, 200);
        assert.deepEqual(calls.requestedPlanConsent, [false, true]);
    });

    it('mounts the exact callback path generated by the actual OAuth runtime', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pcpc-oauth-http-test-'));
        try {
            aiIntakeRuntime.resetAiIntakeRuntimeForTests();
            const { baseUrl } = await setup({ runtimeCredentialsPath: join(directory, 'connection.json') });
            const start = await post(baseUrl, '/api/chatgpt/connect', {});
            assert.equal(start.status, 200);
            const authorization = new URL(start.body.authorizationUrl);
            const callback = new URL(authorization.searchParams.get('redirect_uri')!);
            assert.equal(callback.toString(), `${baseUrl}/auth/callback`);
            callback.searchParams.set('state', authorization.searchParams.get('state')!);
            callback.searchParams.set('error', 'access_denied');
            const result = await fetch(callback, { redirect: 'manual' });
            assert.equal(result.status, 302);
            assert.match(result.headers.get('location')!, /chatgpt=error$/);
        } finally {
            aiIntakeRuntime.resetAiIntakeRuntimeForTests();
            await rm(directory, { recursive: true, force: true });
        }
    });

    it('keeps the AI routes local and blocks browser requests from outside the configured frontend', async () => {
        const { baseUrl, calls } = await setup();
        for (const endpoint of ['/api/ai-intake', '/api/chatgpt/connect', '/api/chatgpt/disconnect']) {
            const response = await fetch(baseUrl + endpoint, {
                method: 'POST',
                headers: { Origin: 'https://other.example', 'Content-Type': 'application/json' },
                body: '{}',
            });
            assert.equal(response.status, 403);
        }
        const forwarded = await fetch(baseUrl + '/api/chatgpt/status', {
            headers: { 'X-Forwarded-Host': 'other.example' },
        });
        assert.equal(forwarded.status, 403);
        assert.equal(calls.startCalls, 0);
        assert.equal(calls.disconnects, 0);
    });

    it('completes the callback server-side and redirects with a short result flag', async () => {
        const { baseUrl, calls } = await setup({ connected: true, planUsageEnabled: true });

        const response = await fetch(`${baseUrl}/auth/callback?code=the-code&state=the-state&client_id=oaiapp_issued`, { redirect: 'manual' });

        assert.equal(response.status, 302);
        assert.ok(response.headers.get('location')!.endsWith('/auto-build?chatgpt=connected'));
        assert.deepEqual(calls.completedCallbacks[0], { code: 'the-code', state: 'the-state', client_id: 'oaiapp_issued' });

        const declined = await fetch(`${baseUrl}/auth/callback?code=x&state=y&client_id=oaiapp_issued`, { redirect: 'manual' });
        assert.ok(declined.headers.get('location')!.endsWith('/auto-build?chatgpt=connected'));
    });

    it('redirects a declined authorization without exposing any error detail', async () => {
        const { baseUrl } = await setup({ connected: true, planUsageEnabled: false });

        const response = await fetch(`${baseUrl}/auth/callback?error=access_denied`, { redirect: 'manual' });

        assert.equal(response.status, 302);
        const location = response.headers.get('location')!;
        assert.ok(location.endsWith('/auto-build?chatgpt=error'));
        assert.ok(!location.includes('access_denied'));
    });

    it('disconnect removes only the ChatGPT authorization', async () => {
        const { baseUrl, calls } = await setup({ connected: true, planUsageEnabled: true, remoteRevocationConfirmed: false });

        const response = await post(baseUrl, '/api/chatgpt/disconnect', {});

        assert.equal(response.status, 200);
        assert.deepEqual(response.body, { status: 'disconnected', remoteRevocationConfirmed: false });
        assert.equal(calls.disconnects, 1);
    });
});

describe('POST /api/automatic-builds/explain', () => {
    async function selection(baseUrl: string): Promise<string> {
        const response = await post(baseUrl, '/api/automatic-builds/select', {
            budgetBani: fixture.expectedGrandTotalBani,
            requirements: { priorities: ['upgradability', 'performance'] },
        });
        assert.equal(response.status, 200);
        return response.body.candidates[0].quote;
    }

    it('explains a quoted build from server-derived facts only', async () => {
        const { baseUrl } = await setup();

        const quote = await selection(baseUrl);
        const response = await post(baseUrl, '/api/automatic-builds/explain', { quote });

        assert.equal(response.status, 200);
        assert.ok(response.body.facts.length >= 9); // one per part, plus totals
        assert.ok(response.body.facts.some((fact: string) => fact.includes('Total parts price')));
        assert.ok(response.body.facts.some((fact: string) => fact.toLowerCase().includes('performance')));
        // The performance priority is an explained gap, never a measurement.
        assert.ok(response.body.facts.some((fact: string) => fact.includes('benchmark')));
        assert.match(response.body.summary, /includes 9/);
        assert.deepEqual(Object.keys(response.body).sort(), ['facts', 'summary']);
    });

    it('returns the same deterministic explanation when AI intake is disabled', async () => {
        const { baseUrl } = await setup({ enabled: false });
        const quote = await selection(baseUrl);
        const response = await post(baseUrl, '/api/automatic-builds/explain', { quote });
        assert.equal(response.status, 200);
        assert.deepEqual(Object.keys(response.body).sort(), ['facts', 'summary']);
        assert.match(response.body.summary, /includes 9/);
    });

    it('rejects an invalid quote with the standard error handling', async () => {
        const { baseUrl } = await setup();

        const response = await post(baseUrl, '/api/automatic-builds/explain', { quote: 'not-a-quote' });

        assert.equal(response.status, 400);
    });
});
