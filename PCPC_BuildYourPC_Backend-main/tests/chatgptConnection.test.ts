// ChatGPT connection lifecycle tests (Chapter 9 prompt 2): simulated OAuth
// sign-in against a temporary credential file. No live credentials.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import {
    AGENT_NAME_HINT,
    ChatGptConnectionError,
    createChatGptConnectionManager,
} from '../src/integrations/chatgpt/connection';
import { ChatGptCredentialRecord, loadConnections, saveConnections } from '../src/integrations/chatgpt/connectionStore';
import { PLAN_USAGE_SCOPE } from '../src/integrations/chatgpt/oauthClient';
import {
    SimulatedIdentity,
    fakeFetch,
    jsonResponse,
    makeIdentity,
    signJwt,
    withOpenAiDiscovery,
} from './chatgptSimHarness';

const REDIRECT_URI = 'http://127.0.0.1:1455/auth/callback';
const REVOCATION_URL = 'https://auth.openai.com/simulated-revoke';

const expiredRegistration: ChatGptCredentialRecord = {
    subject: 'auth|user-1',
    issuer: 'https://auth.openai.com',
    clientId: 'oaiapp_issued',
    extAgentHostId: 'urn:uuid:fake',
    accessToken: 'at_old',
    refreshToken: 'rt_old',
    tokenType: 'Bearer',
    expiresAtMs: 0,
    scopes: [PLAN_USAGE_SCOPE],
    savedAt: '2026-12-10T00:00:00.000Z',
};

async function withTempStore(run: (credentialsPath: string) => Promise<void>): Promise<void> {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'pcpc-chatgpt-test-'));
    try {
        await run(path.join(directory, 'chatgpt-credentials.json'));
    } finally {
        await fs.rm(directory, { recursive: true, force: true });
    }
}

interface SignInHarness {
    identity: SimulatedIdentity;
    fetchFn: typeof fetch;
    requests: { url: string; body: string }[];
    issuedIdToken: () => string;
    setGrantedScope: (scope: string) => void;
    setTokenResponse: (body: Record<string, unknown>) => void;
}

// Wires a full simulated OpenAI token endpoint for sign-in tests.
function makeSignInHarness(identity: SimulatedIdentity, grantedScope = PLAN_USAGE_SCOPE): SignInHarness {
    const epochSeconds = Math.floor(Date.now() / 1000);
    const idToken = signJwt(identity, {
        iss: 'https://auth.openai.com',
        aud: 'oaiapp_issued',
        sub: 'auth|user-1',
        email: 'user@example.com',
        exp: epochSeconds + 3600,
        iat: epochSeconds,
        nonce: '', // overwritten per attempt below
    });
    let currentScope = grantedScope;
    let currentBody: Record<string, unknown> = {
        access_token: 'at_new',
        refresh_token: 'rt_new',
        id_token: idToken,
        token_type: 'Bearer',
        expires_in: 3600,
        scope: currentScope,
    };
    const requests: { url: string; body: string }[] = [];
    const { fetch } = fakeFetch(withOpenAiDiscovery(identity, (request) => {
        if (request.url === 'https://auth.openai.com/api/accounts/oauth/token') {
            requests.push({ url: request.url, body: request.body });
            return jsonResponse(200, currentBody);
        }
        return jsonResponse(404, {});
    }));
    return {
        identity,
        fetchFn: fetch,
        requests,
        issuedIdToken: () => currentBody.id_token as string,
        setGrantedScope: (scope: string) => {
            currentScope = scope;
            currentBody = { ...currentBody, scope };
        },
        setTokenResponse: (body: Record<string, unknown>) => {
            currentBody = body;
        },
    };
}

describe('createChatGptConnectionManager', () => {
    it('persists a stable urn:uuid host id across calls', async () => {
        await withTempStore(async (credentialsPath) => {
            const { fetch } = fakeFetch(() => jsonResponse(404, {}));
            const manager = createChatGptConnectionManager({
                credentialsPath,
                redirectUri: REDIRECT_URI,
                fetchFn: fetch,
            });

            const first = await manager.getHostId();
            const second = await manager.getHostId();

            assert.match(first, /^urn:uuid:[0-9a-f-]{36}$/);
            assert.equal(first, second);
        });
    });

    it('completes a first sign-in with dynamic registration and stores the issued client id', async () => {
        await withTempStore(async (credentialsPath) => {
            const identity = makeIdentity();
            const harness = makeSignInHarness(identity);
            const manager = createChatGptConnectionManager({
                credentialsPath,
                redirectUri: REDIRECT_URI,
                fetchFn: harness.fetchFn,
            });

            const start = await manager.startAuthorization();
            assert.ok(start.isNewRegistration);
            assert.equal(start.redirectUri, REDIRECT_URI);
            const authorizeUrl = new URL(start.authorizationUrl);
            assert.equal(authorizeUrl.searchParams.get('client_id'), 'dynamic_agent_client');
            assert.equal(authorizeUrl.searchParams.get('agent_name_hint'), AGENT_NAME_HINT);

            const state = authorizeUrl.searchParams.get('state')!;
            const nonce = authorizeUrl.searchParams.get('nonce')!;
            // Simulate the callback returning the issued client id; rewrite the
            // ID-token nonce so it matches this attempt.
            const claims = JSON.parse(Buffer.from(harness.issuedIdToken().split('.')[1], 'base64url').toString('utf8'));
            harness.setTokenResponse({
                access_token: 'at_new',
                refresh_token: 'rt_new',
                id_token: signJwt(identity, { ...claims, aud: 'oaiapp_issued', nonce }),
                token_type: 'Bearer',
                expires_in: 3600,
                scope: PLAN_USAGE_SCOPE,
            });
            const summary = await manager.completeAuthorization({
                state,
                code: 'the-code',
                client_id: 'oaiapp_issued',
                scope: PLAN_USAGE_SCOPE,
            });

            assert.equal(summary.clientId, 'oaiapp_issued');
            assert.equal(summary.planUsageEnabled, true);
            assert.equal(summary.email, 'user@example.com');
            assert.equal(harness.requests[0].url, 'https://auth.openai.com/api/accounts/oauth/token');
            const form = new URLSearchParams(harness.requests[0].body);
            assert.equal(form.get('client_id'), 'oaiapp_issued');
            assert.notEqual(form.get('code_verifier'), null);

            const connections = await loadConnections(credentialsPath);
            assert.equal(connections.length, 1);
            assert.equal(connections[0].clientId, 'oaiapp_issued');
            assert.equal(connections[0].subject, 'auth|user-1');
            assert.ok(connections[0].scopes.includes(PLAN_USAGE_SCOPE));
            // Credential file is owner-only.
            const stat = await fs.stat(credentialsPath);
            assert.equal(stat.mode & 0o777, 0o600);

            const status = await manager.getStatus();
            assert.equal(status.connected, true);
            assert.equal(status.planUsageEnabled, true);
        });
    });

    it('keeps a sign-in-only connection when plan consent is declined', async () => {
        await withTempStore(async (credentialsPath) => {
            const identity = makeIdentity();
            const harness = makeSignInHarness(identity);
            harness.setGrantedScope('openid profile email');
            const manager = createChatGptConnectionManager({
                credentialsPath,
                redirectUri: REDIRECT_URI,
                fetchFn: harness.fetchFn,
            });

            const start = await manager.startAuthorization();
            const authorizeUrl = new URL(start.authorizationUrl);
            const nonce = authorizeUrl.searchParams.get('nonce')!;
            const claims = JSON.parse(Buffer.from(harness.issuedIdToken().split('.')[1], 'base64url').toString('utf8'));
            harness.setTokenResponse({
                access_token: 'at_new',
                refresh_token: 'rt_new',
                id_token: signJwt(identity, { ...claims, aud: 'oaiapp_issued', nonce }),
                token_type: 'Bearer',
                expires_in: 3600,
                scope: 'openid profile email',
            });
            const summary = await manager.completeAuthorization({ state: authorizeUrl.searchParams.get('state')!, code: 'c', client_id: 'oaiapp_issued' });

            assert.equal(summary.planUsageEnabled, false);
            const status = await manager.getStatus();
            assert.equal(status.connected, true);
            assert.equal(status.planUsageEnabled, false);
        });
    });

    it('rejects a callback whose state does not match the pending attempt', async () => {
        await withTempStore(async (credentialsPath) => {
            const harness = makeSignInHarness(makeIdentity());
            const manager = createChatGptConnectionManager({
                credentialsPath,
                redirectUri: REDIRECT_URI,
                fetchFn: harness.fetchFn,
            });
            await manager.startAuthorization();

            await assert.rejects(
                manager.completeAuthorization({ state: 'forged', code: 'c', client_id: 'oaiapp_issued' }),
                ChatGptConnectionError,
            );
        });
    });

    it('rejects a registration callback without an issued client id', async () => {
        await withTempStore(async (credentialsPath) => {
            const harness = makeSignInHarness(makeIdentity());
            const manager = createChatGptConnectionManager({
                credentialsPath,
                redirectUri: REDIRECT_URI,
                fetchFn: harness.fetchFn,
            });
            const start = await manager.startAuthorization();

            await assert.rejects(
                manager.completeAuthorization({ state: new URL(start.authorizationUrl).searchParams.get('state')!, code: 'c' }),
                (error: unknown) =>
                    error instanceof ChatGptConnectionError &&
                    error.message.includes('no issued client id'),
            );
        });
    });

    it('surfaces a declined authorization without exchanging a code', async () => {
        await withTempStore(async (credentialsPath) => {
            const harness = makeSignInHarness(makeIdentity());
            const manager = createChatGptConnectionManager({
                credentialsPath,
                redirectUri: REDIRECT_URI,
                fetchFn: harness.fetchFn,
            });
            const start = await manager.startAuthorization();

            await assert.rejects(
                manager.completeAuthorization({ state: new URL(start.authorizationUrl).searchParams.get('state')!, error: 'access_denied' }),
                (error: unknown) => error instanceof ChatGptConnectionError && error.message.includes('access_denied'),
            );
            assert.equal(harness.requests.length, 0);
        });
    });

    it('refreshes an expired access token and stores the replacement refresh token', async () => {
        await withTempStore(async (credentialsPath) => {
            const identity = makeIdentity();
            const harness = makeSignInHarness(identity);
            const nowMs = Date.now();
            let currentTime = nowMs;
            const manager = createChatGptConnectionManager({
                credentialsPath,
                redirectUri: REDIRECT_URI,
                fetchFn: harness.fetchFn,
                now: () => new Date(currentTime),
            });
            const start = await manager.startAuthorization();
            const nonce = new URL(start.authorizationUrl).searchParams.get('nonce')!;
            const claims = JSON.parse(Buffer.from(harness.issuedIdToken().split('.')[1], 'base64url').toString('utf8'));
            harness.setTokenResponse({
                access_token: 'at_old',
                refresh_token: 'rt_old',
                id_token: signJwt(identity, { ...claims, aud: 'oaiapp_issued', nonce }),
                token_type: 'Bearer',
                expires_in: 3600,
                scope: PLAN_USAGE_SCOPE,
            });
            await manager.completeAuthorization({ state: new URL(start.authorizationUrl).searchParams.get('state')!, code: 'c', client_id: 'oaiapp_issued' });

            // Advance past the one-hour access-token lifetime (minus skew).
            currentTime = nowMs + 3600 * 1000;
            harness.setTokenResponse({
                access_token: 'at_refreshed',
                refresh_token: 'rt_rotated',
                token_type: 'Bearer',
                expires_in: 3600,
                scope: PLAN_USAGE_SCOPE,
            });
            const token = await manager.getValidAccessToken();

            assert.equal(token.accessToken, 'at_refreshed');
            const connections = await loadConnections(credentialsPath);
            assert.equal(connections[0].accessToken, 'at_refreshed');
            assert.equal(connections[0].refreshToken, 'rt_rotated');
            const form = new URLSearchParams(harness.requests[1].body);
            assert.equal(form.get('grant_type'), 'refresh_token');
            assert.equal(form.get('refresh_token'), 'rt_old');
        });
    });

    it('clears revoked credentials on a terminal refresh error and asks for reconnection', async () => {
        await withTempStore(async (credentialsPath) => {
            const identity = makeIdentity();
            const harness = makeSignInHarness(identity);
            const nowMs = Date.now();
            let currentTime = nowMs;
            const manager = createChatGptConnectionManager({
                credentialsPath,
                redirectUri: REDIRECT_URI,
                fetchFn: harness.fetchFn,
                now: () => new Date(currentTime),
            });
            const start = await manager.startAuthorization();
            const nonce = new URL(start.authorizationUrl).searchParams.get('nonce')!;
            const claims = JSON.parse(Buffer.from(harness.issuedIdToken().split('.')[1], 'base64url').toString('utf8'));
            harness.setTokenResponse({
                access_token: 'at_old',
                refresh_token: 'rt_old',
                id_token: signJwt(identity, { ...claims, aud: 'oaiapp_issued', nonce }),
                token_type: 'Bearer',
                expires_in: 3600,
                scope: PLAN_USAGE_SCOPE,
            });
            await manager.completeAuthorization({ state: new URL(start.authorizationUrl).searchParams.get('state')!, code: 'c', client_id: 'oaiapp_issued' });

            currentTime = nowMs + 3600 * 1000;
            harness.setTokenResponse({ error: 'invalid_grant', error_description: 'refresh token invalidated' });
            await assert.rejects(
                manager.getValidAccessToken(),
                (error: unknown) =>
                    error instanceof ChatGptConnectionError && error.code === 'reauthorization_required',
            );
            const connections = await loadConnections(credentialsPath);
            assert.equal(connections.length, 1);
            assert.equal(connections[0].accessToken, undefined);
            assert.equal(connections[0].refreshToken, undefined);
            const reconnect = await manager.startAuthorization();
            assert.equal(new URL(reconnect.authorizationUrl).searchParams.get('client_id'), 'oaiapp_issued');
        });
    });

    it('reports not_connected when nothing has been authorized', async () => {
        await withTempStore(async (credentialsPath) => {
            const { fetch } = fakeFetch(() => jsonResponse(404, {}));
            const manager = createChatGptConnectionManager({
                credentialsPath,
                redirectUri: REDIRECT_URI,
                fetchFn: fetch,
            });

            const status = await manager.getStatus();
            assert.equal(status.connected, false);
            await assert.rejects(
                manager.getValidAccessToken(),
                (error: unknown) => error instanceof ChatGptConnectionError && error.code === 'not_connected',
            );
        });
    });

    it('requests plan consent only on explicit reconnect, using the existing registration', async () => {
        await withTempStore(async credentialsPath => {
            await saveConnections(credentialsPath, [{ ...expiredRegistration, scopes: ['openid'] }]);
            const manager = createChatGptConnectionManager({ credentialsPath, redirectUri: REDIRECT_URI });
            const normal = new URL((await manager.startAuthorization()).authorizationUrl);
            assert.equal(normal.searchParams.get('prompt'), null);
            const reconnect = new URL((await manager.startAuthorization({ requestPlanConsent: true })).authorizationUrl);
            assert.equal(reconnect.searchParams.get('client_id'), expiredRegistration.clientId);
            assert.equal(reconnect.searchParams.get('prompt'), 'consent');
            assert.ok(reconnect.searchParams.get('scope')?.split(' ').includes(PLAN_USAGE_SCOPE));
        });
    });

    it('rejects a token when the refresh removes plan consent', async () => {
        await withTempStore(async credentialsPath => {
            await saveConnections(credentialsPath, [expiredRegistration]);
            const { fetch } = fakeFetch(() => jsonResponse(200, {
                access_token: 'at_refreshed',
                refresh_token: 'rt_rotated',
                expires_in: 3600,
                scope: '',
            }));
            const manager = createChatGptConnectionManager({ credentialsPath, redirectUri: REDIRECT_URI, fetchFn: fetch });
            await assert.rejects(manager.getValidAccessToken(),
                (error: unknown) => error instanceof ChatGptConnectionError && error.code === 'plan_consent_declined');
            assert.equal((await manager.getStatus()).planUsageEnabled, false);
        });
    });

    it('serializes refresh and disconnect, revokes the rotated token and retains the registration', async () => {
        await withTempStore(async credentialsPath => {
            await saveConnections(credentialsPath, [expiredRegistration]);
            let enterRefresh!: () => void;
            const enteredRefresh = new Promise<void>(resolve => { enterRefresh = resolve; });
            let finishRefresh!: () => void;
            const finish = new Promise<void>(resolve => { finishRefresh = resolve; });
            const { fetch, requests } = fakeFetch(async request => {
                if (request.url.endsWith('/oauth/token')) {
                    enterRefresh();
                    await finish;
                    return jsonResponse(200, { access_token: 'at_new', refresh_token: 'rt_rotated', expires_in: 3600 });
                }
                if (request.url.endsWith('/openid-configuration')) return jsonResponse(200, { revocation_endpoint: REVOCATION_URL });
                if (request.url === REVOCATION_URL) return new Response(null, { status: 200 });
                return jsonResponse(404, {});
            });
            const manager = createChatGptConnectionManager({ credentialsPath, redirectUri: REDIRECT_URI, fetchFn: fetch });
            const refresh = assert.rejects(manager.getValidAccessToken(), /was disconnected/);
            await enteredRefresh;
            const disconnect = manager.disconnect();
            finishRefresh();
            await refresh;
            assert.deepEqual(await disconnect, { remoteRevocationConfirmed: true });
            assert.deepEqual(await manager.getStatus(), { connected: false, planUsageEnabled: false });
            const [registration] = await loadConnections(credentialsPath);
            assert.equal(registration.clientId, expiredRegistration.clientId);
            assert.equal(registration.accessToken, undefined);
            assert.equal(registration.refreshToken, undefined);
            const revocation = requests.find(request => request.url === REVOCATION_URL);
            assert.equal(new URLSearchParams(revocation?.body).get('token'), 'rt_rotated');
            assert.equal(requests.filter(request => request.url.endsWith('/oauth/token')).length, 1);
        });
    });
});
