// Simulated OAuth/provider responses for the Chapter 9 prompt 2 tests.
// No test in this suite contacts a live endpoint: every HTTP call goes
// through a fake fetch wired to in-memory responses.

import { createSign, generateKeyPairSync } from 'crypto';

export interface SimulatedIdentity {
    privateKeyPem: string;
    publicJwk: Record<string, unknown>;
    kid: string;
}

export function makeIdentity(kid = 'test-key-1'): SimulatedIdentity {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const publicJwk = publicKey.export({ format: 'jwk' }) as Record<string, unknown>;
    return {
        privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
        publicJwk: { ...publicJwk, kid, alg: 'RS256', use: 'sig' },
        kid,
    };
}

const base64urlJson = (value: unknown): string =>
    Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');

// Signs a compact RS256 JWT the way the real issuer would.
export function signJwt(identity: SimulatedIdentity, payload: Record<string, unknown>): string {
    const header = { alg: 'RS256', kid: identity.kid, typ: 'JWT' };
    const signingInput = `${base64urlJson(header)}.${base64urlJson(payload)}`;
    const signer = createSign('RSA-SHA256');
    signer.update(signingInput);
    return `${signingInput}.${signer.sign(identity.privateKeyPem).toString('base64url')}`;
}

export function signJwtWithWrongKey(payload: Record<string, unknown>): string {
    return signJwt(makeIdentity('other-key'), payload);
}

export function jsonResponse(status: number, body: unknown): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
    });
}

// Builds an SSE Response whose body streams the given events as
// `data: <json>` lines, exactly like the Responses API.
export function sseResponse(events: unknown[]): Response {
    const encoder = new TextEncoder();
    const body = events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('');
    const stream = new ReadableStream({
        start(controller) {
            controller.enqueue(encoder.encode(body));
            controller.close();
        },
    });
    return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
    });
}

export interface RecordedRequest {
    url: string;
    method: string;
    headers: Record<string, string>;
    body: string;
}

// A fake fetch that records every call and answers from a handler.
export function fakeFetch(
    handler: (request: RecordedRequest) => Response | Promise<Response>,
): { fetch: typeof fetch; requests: RecordedRequest[] } {
    const requests: RecordedRequest[] = [];
    const fetchFn = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const headers: Record<string, string> = {};
        const headerInit = new Headers(init?.headers ?? (typeof input !== 'string' && !(input instanceof URL) ? input.headers : undefined));
        headerInit.forEach((value, key) => { headers[key] = value; });
        const request: RecordedRequest = {
            url,
            method: init?.method ?? (typeof input !== 'string' && !(input instanceof URL) ? input.method : 'GET'),
            headers,
            body: typeof init?.body === 'string' ? init.body : '',
        };
        requests.push(request);
        return handler(request);
    }) as typeof fetch;
    return { fetch: fetchFn, requests };
}

export const SIMULATED_ISSUED_CLIENT_ID = 'oaiapp_issued';

export interface SignInHarness {
    identity: SimulatedIdentity;
    fetchFn: typeof fetch;
    tokenRequests: { url: string; body: string }[];
    issuedIdToken: () => string;
    setTokenResponse: (body: Record<string, unknown>) => void;
}

// Wires a full simulated OpenAI token endpoint (discovery, JWKS, token
// exchange/refresh) for sign-in tests. The ID token is signed by the
// simulated identity; `finishSignIn` re-signs it with the attempt nonce.
export function makeSignInHarness(
    identity: SimulatedIdentity,
    initialTokenBody?: Record<string, unknown>,
): SignInHarness {
    const epochSeconds = Math.floor(Date.now() / 1000);
    const idToken = signJwt(identity, {
        iss: 'https://auth.openai.com',
        aud: SIMULATED_ISSUED_CLIENT_ID,
        sub: 'auth|user-1',
        email: 'user@example.com',
        exp: epochSeconds + 3600,
        iat: epochSeconds,
        nonce: '',
    });
    let currentBody: Record<string, unknown> = initialTokenBody ?? {
        access_token: 'at_new',
        refresh_token: 'rt_new',
        id_token: idToken,
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',
    };
    const tokenRequests: { url: string; body: string }[] = [];
    const { fetch } = fakeFetch(withOpenAiDiscovery(identity, (request) => {
        if (request.url === 'https://auth.openai.com/api/accounts/oauth/token') {
            tokenRequests.push({ url: request.url, body: request.body });
            return jsonResponse(200, currentBody);
        }
        return jsonResponse(404, {});
    }));
    return {
        identity,
        fetchFn: fetch,
        tokenRequests,
        issuedIdToken: () => currentBody.id_token as string,
        setTokenResponse: (body: Record<string, unknown>) => {
            currentBody = body;
        },
    };
}

// Drives a simulated first sign-in against a real connection manager: reads
// the pending state/nonce from the authorize URL, re-signs the ID token with
// the attempt nonce, and completes the callback with the issued client id.
export async function finishSignIn(
    manager: { startAuthorization(): Promise<{ authorizationUrl: string }>; completeAuthorization(params: Record<string, string>): Promise<unknown> },
    harness: SignInHarness,
    // Override the granted scopes to simulate declined plan consent.
    grantedScope = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',
): Promise<void> {
    const start = await manager.startAuthorization();
    const authorizeUrl = new URL(start.authorizationUrl);
    const nonce = authorizeUrl.searchParams.get('nonce')!;
    const claims = JSON.parse(Buffer.from(harness.issuedIdToken().split('.')[1], 'base64url').toString('utf8')) as Record<string, unknown>;
    harness.setTokenResponse({
        access_token: 'at_new',
        refresh_token: 'rt_new',
        id_token: signJwt(harness.identity, { ...claims, nonce }),
        token_type: 'Bearer',
        expires_in: 3600,
        scope: grantedScope,
    });
    await manager.completeAuthorization({
        state: authorizeUrl.searchParams.get('state')!,
        code: 'the-code',
        client_id: SIMULATED_ISSUED_CLIENT_ID,
    });
}

// Standard OpenAI discovery + JWKS responses keyed to a simulated identity.
export function withOpenAiDiscovery(
    identity: SimulatedIdentity,
    handler: (request: RecordedRequest) => Response | Promise<Response>,
): (request: RecordedRequest) => Response | Promise<Response> {
    return (request) => {
        if (request.url === 'https://auth.openai.com/.well-known/openid-configuration') {
            return jsonResponse(200, {
                issuer: 'https://auth.openai.com',
                jwks_uri: 'https://auth.openai.com/.well-known/jwks.json',
            });
        }
        if (request.url === 'https://auth.openai.com/.well-known/jwks.json') {
            return jsonResponse(200, { keys: [identity.publicJwk] });
        }
        return handler(request);
    };
}
