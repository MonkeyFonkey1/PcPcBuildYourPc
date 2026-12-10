// OAuth and ID-token tests for the ChatGPT integration (Chapter 9 prompt 2),
// run entirely against simulated responses.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    DYNAMIC_REGISTRATION_CLIENT_ID,
    OPENAI_ISSUER,
    OauthError,
    REQUESTED_SCOPES,
    buildAuthorizationUrl,
    exchangeAuthorizationCode,
    generateHostId,
    generatePkce,
    hasPlanUsageScope,
    isTerminalRefreshErrorCode,
    parseCallback,
    refreshAccessToken,
    validateIdToken,
} from '../src/integrations/chatgpt/oauthClient';
import {
    SimulatedIdentity,
    fakeFetch,
    jsonResponse,
    makeIdentity,
    signJwt,
    signJwtWithWrongKey,
    withOpenAiDiscovery,
} from './chatgptSimHarness';

const REDIRECT_URI = 'http://127.0.0.1:1455/auth/callback';

describe('generatePkce', () => {
    it('produces an S256 challenge derived from the verifier', () => {
        const { verifier, challenge } = generatePkce();

        assert.ok(verifier.length >= 43);
        assert.notEqual(verifier, challenge);
        assert.equal(challenge.length, 43);
        assert.doesNotMatch(challenge, /[+/=]/);
    });

    it('produces a fresh pair on every call', () => {
        assert.notDeepEqual(generatePkce(), generatePkce());
    });
});

describe('generateHostId', () => {
    it('uses the documented urn:uuid format and is stable per call-site persistence', () => {
        const hostId = generateHostId();
        assert.match(hostId, /^urn:uuid:[0-9a-f-]{36}$/);
        assert.notEqual(hostId, generateHostId());
    });
});

describe('buildAuthorizationUrl', () => {
    const base = {
        clientId: DYNAMIC_REGISTRATION_CLIENT_ID,
        redirectUri: REDIRECT_URI,
        extAgentHostId: 'urn:uuid:0d0f4b7c-0000-4000-8000-000000000000',
        state: 'state-value',
        nonce: 'nonce-value',
        codeChallenge: 'challenge-value',
    };

    it('sends the documented authorization parameters', () => {
        const url = new URL(buildAuthorizationUrl({ ...base, agentNameHint: 'PcPcBuildYourPC' }));

        assert.equal(url.origin + url.pathname, 'https://auth.openai.com/api/accounts/authorize');
        assert.equal(url.searchParams.get('response_type'), 'code');
        assert.equal(url.searchParams.get('client_id'), DYNAMIC_REGISTRATION_CLIENT_ID);
        assert.equal(url.searchParams.get('redirect_uri'), REDIRECT_URI);
        assert.equal(url.searchParams.get('scope'), REQUESTED_SCOPES.join(' '));
        assert.equal(url.searchParams.get('resource'), 'https://api.openai.com/v1');
        assert.equal(url.searchParams.get('state'), 'state-value');
        assert.equal(url.searchParams.get('nonce'), 'nonce-value');
        assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
        assert.equal(url.searchParams.get('code_challenge'), 'challenge-value');
        assert.equal(url.searchParams.get('ext_agent_host_id'), base.extAgentHostId);
        assert.equal(url.searchParams.get('agent_name_hint'), 'PcPcBuildYourPC');
    });

    it('rejects a localhost redirect because the flow requires 127.0.0.1', () => {
        assert.throws(
            () => buildAuthorizationUrl({ ...base, redirectUri: 'http://localhost:1455/auth/callback' }),
            OauthError,
        );
    });

    it('rejects registration metadata on a reauthorization request', () => {
        assert.throws(
            () => buildAuthorizationUrl({ ...base, clientId: 'oaiapp_issued', agentNameHint: 'PcPcBuildYourPC' }),
            (error: unknown) => error instanceof OauthError && error.code === 'invalid_request',
        );
    });
});

describe('parseCallback', () => {
    it('accepts a matching callback with the issued client id', () => {
        const parsed = parseCallback({
            state: 'state-value',
            code: 'the-code',
            client_id: 'oaiapp_issued',
            scope: 'chatgpt.tokens.use.direct email offline_access openid profile resource.invoke',
        }, 'state-value');

        assert.deepEqual(parsed, {
            kind: 'code',
            code: 'the-code',
            clientId: 'oaiapp_issued',
            grantedScope: 'chatgpt.tokens.use.direct email offline_access openid profile resource.invoke',
        });
    });

    it('surfaces an OAuth error such as access_denied without exchanging anything', () => {
        const parsed = parseCallback({ state: 'state-value', error: 'access_denied' }, 'state-value');
        assert.deepEqual(parsed, { kind: 'denied', error: 'access_denied' });
    });

    it('rejects a state mismatch outright', () => {
        const parsed = parseCallback({ state: 'forged', code: 'x' }, 'state-value');
        assert.equal(parsed.kind, 'invalid');
    });

    it('rejects a callback without a code', () => {
        const parsed = parseCallback({ state: 'state-value' }, 'state-value');
        assert.equal(parsed.kind, 'invalid');
    });
});

describe('exchangeAuthorizationCode', () => {
    it('posts a form-encoded authorization_code grant without a client secret', async () => {
        const { fetch, requests } = fakeFetch(() => jsonResponse(200, {
            access_token: 'at_1',
            refresh_token: 'rt_1',
            id_token: 'idt_1',
            token_type: 'Bearer',
            expires_in: 3600,
            scope: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',
        }));

        const result = await exchangeAuthorizationCode({
            code: 'the-code',
            clientId: 'oaiapp_issued',
            redirectUri: REDIRECT_URI,
            codeVerifier: 'verifier-value',
            fetchFn: fetch,
        });

        assert.equal(result.accessToken, 'at_1');
        assert.equal(result.refreshToken, 'rt_1');
        assert.equal(result.tokenType, 'Bearer');
        assert.equal(result.expiresIn, 3600);
        assert.ok(hasPlanUsageScope(result.scopes));
        assert.equal(requests.length, 1);
        assert.equal(requests[0].url, 'https://auth.openai.com/api/accounts/oauth/token');
        assert.equal(requests[0].method, 'POST');
        assert.equal(requests[0].headers['content-type'], 'application/x-www-form-urlencoded');
        const form = new URLSearchParams(requests[0].body);
        assert.equal(form.get('grant_type'), 'authorization_code');
        assert.equal(form.get('code'), 'the-code');
        assert.equal(form.get('client_id'), 'oaiapp_issued');
        assert.equal(form.get('code_verifier'), 'verifier-value');
        assert.equal(form.get('redirect_uri'), REDIRECT_URI);
        assert.equal(form.get('resource'), 'https://api.openai.com/v1');
        assert.equal(form.get('client_secret'), null);
    });

    it('surfaces invalid_grant from the token endpoint as a typed OauthError', async () => {
        const { fetch } = fakeFetch(() => jsonResponse(400, { error: 'invalid_grant', error_description: 'code expired' }));

        await assert.rejects(
            exchangeAuthorizationCode({
                code: 'stale-code',
                clientId: 'oaiapp_issued',
                redirectUri: REDIRECT_URI,
                codeVerifier: 'verifier-value',
                fetchFn: fetch,
            }),
            (error: unknown) => error instanceof OauthError && error.code === 'invalid_grant',
        );
    });
});

describe('refreshAccessToken', () => {
    it('sends a refresh_token grant and returns the replacement refresh token', async () => {
        const { fetch, requests } = fakeFetch(() => jsonResponse(200, {
            access_token: 'at_2',
            refresh_token: 'rt_2',
            token_type: 'Bearer',
            expires_in: 3600,
            scope: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',
        }));

        const result = await refreshAccessToken({ refreshToken: 'rt_1', clientId: 'oaiapp_issued', fetchFn: fetch });

        assert.equal(result.accessToken, 'at_2');
        assert.equal(result.refreshToken, 'rt_2');
        const form = new URLSearchParams(requests[0].body);
        assert.equal(form.get('grant_type'), 'refresh_token');
        assert.equal(form.get('refresh_token'), 'rt_1');
        assert.equal(form.get('client_id'), 'oaiapp_issued');
    });

    it('classifies documented terminal refresh errors', () => {
        for (const code of ['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused']) {
            assert.ok(isTerminalRefreshErrorCode(code), code);
        }
        assert.ok(!isTerminalRefreshErrorCode('invalid_client'));
        assert.ok(!isTerminalRefreshErrorCode('temporarily_unavailable'));
    });
});

describe('validateIdToken', () => {
    const identity: SimulatedIdentity = makeIdentity();
    const now = new Date('2026-12-10T12:00:00Z');
    const epochSeconds = Math.floor(now.getTime() / 1000);
    const validClaims = {
        iss: OPENAI_ISSUER,
        aud: 'oaiapp_issued',
        sub: 'auth|user-1',
        email: 'user@example.com',
        exp: epochSeconds + 3600,
        iat: epochSeconds,
        nonce: 'nonce-value',
    };

    function validate(idToken: string, overrides: Record<string, unknown> = {}) {
        return validateIdToken({
            idToken,
            jwks: { keys: [identity.publicJwk] },
            expectedClientId: 'oaiapp_issued',
            expectedIssuer: OPENAI_ISSUER,
            expectedNonce: 'nonce-value',
            now,
            ...overrides,
        });
    }

    it('accepts a correctly signed token and returns the verified identity', () => {
        const claims = validate(signJwt(identity, validClaims));

        assert.equal(claims.subject, 'auth|user-1');
        assert.equal(claims.email, 'user@example.com');
        assert.equal(claims.issuer, OPENAI_ISSUER);
    });

    it('rejects a token signed by another key', () => {
        assert.throws(() => validate(signJwtWithWrongKey(validClaims)), OauthError);
    });

    it('rejects a wrong issuer', () => {
        assert.throws(
            () => validate(signJwt(identity, { ...validClaims, iss: 'https://evil.example.com' })),
            (error: unknown) => error instanceof OauthError && error.message.includes('issuer'),
        );
    });

    it('rejects an audience that does not include the issued client id', () => {
        assert.throws(() => validate(signJwt(identity, { ...validClaims, aud: 'oaiapp_other' })), OauthError);
    });

    it('rejects an expired token and a mismatched nonce', () => {
        assert.throws(
            () => validate(signJwt(identity, { ...validClaims, exp: epochSeconds - 7200 })),
            (error: unknown) => error instanceof OauthError && error.message.includes('expired'),
        );
        assert.throws(
            () => validate(signJwt(identity, { ...validClaims, nonce: 'other-nonce' })),
            (error: unknown) => error instanceof OauthError && error.message.includes('nonce'),
        );
    });

    it('rejects a non-RS256 token and a truncated JWT', () => {
        assert.throws(() => validate('not-a-jwt'), OauthError);
        const forged = `eyJhbGciOiJub25lIn0.${Buffer.from(JSON.stringify(validClaims)).toString('base64url')}.`;
        assert.throws(() => validate(forged), (error: unknown) => error instanceof OauthError && error.message.includes('algorithm'));
    });
});

describe('fetchJwks', () => {
    it('resolves the JWKS through the discovery document', async () => {
        const identity = makeIdentity();
        const { fetch } = fakeFetch(withOpenAiDiscovery(identity, () => jsonResponse(500, {})));

        const jwks = await import('../src/integrations/chatgpt/oauthClient').then(module => module.fetchJwks(fetch));

        assert.equal(jwks.keys.length, 1);
        assert.equal((jwks.keys[0] as Record<string, unknown>).kid, identity.kid);
    });
});
