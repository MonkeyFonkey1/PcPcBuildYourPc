// Sign in with ChatGPT OAuth client for the local demo (Chapter 9 prompt 2).
//
// Implements the documented token-sharing open-source flow:
// dynamic client registration on first sign-in (`client_id=dynamic_agent_client`),
// loopback redirect with state + nonce + PKCE (S256), form-encoded
// authorization-code exchange without a client secret, ID-token validation
// against OpenAI's published JWKS, and refresh-token rotation. Network access
// is injectable so tests run with simulated OAuth responses and no live
// credentials.

import { createHash, createPublicKey, randomBytes, randomUUID, verify as cryptoVerify, KeyObject } from 'crypto';

export const AUTHORIZE_URL = 'https://auth.openai.com/api/accounts/authorize';
export const TOKEN_URL = 'https://auth.openai.com/api/accounts/oauth/token';
export const OPENAI_DISCOVERY_URL = 'https://auth.openai.com/.well-known/openid-configuration';
export const OPENAI_RESOURCE = 'https://api.openai.com/v1';
export const OPENAI_ISSUER = 'https://auth.openai.com';
export const CHATGPT_CALLBACK_PATH = '/auth/callback';
const OAUTH_TIMEOUT_MS = 10_000;

// Identity scopes plus the ChatGPT plan-usage scopes. The full set is
// requested on every sign-in so a later plan-consent decision is a
// reauthorization, not a new registration.
export const REQUESTED_SCOPES = [
    'openid',
    'profile',
    'email',
    'offline_access',
    'resource.invoke',
    'chatgpt.tokens.use.direct',
] as const;

// The granted scope that actually authorizes plan usage. A valid ID token
// alone does not authorize inference against the user's plan.
export const PLAN_USAGE_SCOPE = 'chatgpt.tokens.use.direct';

// The first-time registration entrypoint; the callback returns the issued
// client id that must be saved and reused. It is never stored as the
// connection's client id.
export const DYNAMIC_REGISTRATION_CLIENT_ID = 'dynamic_agent_client';

export class OauthError extends Error {
    readonly code: string;

    constructor(code: string, message: string) {
        super(message);
        this.name = new.target.name;
        this.code = code;
    }
}

// Terminal refresh failures: the stored tokens are unusable and the user must
// sign in again. Transient failures are not listed here and keep credentials.
const TERMINAL_REFRESH_ERROR_CODES = new Set([
    'invalid_grant',
    'invalid_refresh_token',
    'token_expired',
    'refresh_token_expired',
    'refresh_token_invalidated',
    'refresh_token_reused',
]);

export function isTerminalRefreshErrorCode(code: string): boolean {
    return TERMINAL_REFRESH_ERROR_CODES.has(code);
}

export interface PkcePair {
    verifier: string;
    challenge: string;
}

export function generatePkce(): PkcePair {
    const verifier = randomBytes(48).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    return { verifier, challenge };
}

export function generateState(): string {
    return randomBytes(24).toString('base64url');
}

export function generateNonce(): string {
    return randomBytes(24).toString('base64url');
}

// Stable per-host identifier, required before first sign-in. The uuid form is
// one of the documented supported formats; it is an opaque label, not a
// credential.
export function generateHostId(): string {
    return `urn:uuid:${randomUUID()}`;
}

export interface AuthorizationRequestParams {
    clientId: string;
    redirectUri: string;
    extAgentHostId: string;
    state: string;
    nonce: string;
    codeChallenge: string;
    // Display metadata for initial dynamic registration only.
    agentNameHint?: string;
    // Hints for reauthorization of a known account.
    idTokenHint?: string;
    loginHint?: string;
    requestPlanConsent?: boolean;
}

export function buildAuthorizationUrl(params: AuthorizationRequestParams): string {
    if (!params.redirectUri.endsWith(CHATGPT_CALLBACK_PATH)
        || !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(params.redirectUri.slice(0, -CHATGPT_CALLBACK_PATH.length))) {
        throw new OauthError('invalid_redirect_uri', 'the loopback callback must use 127.0.0.1 and the /auth/callback path');
    }
    const url = new URL(AUTHORIZE_URL);
    const query = url.searchParams;
    query.set('response_type', 'code');
    query.set('client_id', params.clientId);
    query.set('redirect_uri', params.redirectUri);
    query.set('scope', REQUESTED_SCOPES.join(' '));
    query.set('resource', OPENAI_RESOURCE);
    query.set('state', params.state);
    query.set('nonce', params.nonce);
    query.set('code_challenge_method', 'S256');
    query.set('code_challenge', params.codeChallenge);
    query.set('ext_agent_host_id', params.extAgentHostId);
    if (params.requestPlanConsent) query.set('prompt', 'consent');
    // Registration metadata only on the initial registration request.
    if (params.agentNameHint !== undefined) {
        if (params.clientId !== DYNAMIC_REGISTRATION_CLIENT_ID) {
            throw new OauthError(
                'invalid_request',
                'agent_name_hint belongs to initial dynamic registration only',
            );
        }
        query.set('agent_name_hint', params.agentNameHint);
    }
    if (params.idTokenHint !== undefined) query.set('id_token_hint', params.idTokenHint);
    if (params.loginHint !== undefined) query.set('login_hint', params.loginHint);
    return url.toString();
}

export interface ParsedCallbackResult {
    kind: 'code';
    code: string;
    // Present on new registration; must be retained and reused.
    clientId?: string;
    grantedScope?: string;
}

export type ParsedCallback = ParsedCallbackResult | { kind: 'denied'; error: string } | { kind: 'invalid'; error: string };

// Validates the loopback callback against the pending attempt. An OAuth error
// (for example access_denied when the user declines) is surfaced as `denied`
// and never exchanged; a state mismatch is rejected outright.
export function parseCallback(params: Record<string, string>, pendingState: string): ParsedCallback {
    if (params.state !== pendingState) {
        return { kind: 'invalid', error: 'callback state does not match the pending authorization attempt' };
    }
    if (typeof params.error === 'string' && params.error !== '') {
        return { kind: 'denied', error: params.error };
    }
    if (typeof params.code !== 'string' || params.code === '') {
        return { kind: 'invalid', error: 'callback carries no authorization code' };
    }
    return {
        kind: 'code',
        code: params.code,
        ...(typeof params.client_id === 'string' && params.client_id !== '' ? { clientId: params.client_id } : {}),
        ...(typeof params.scope === 'string' && params.scope !== '' ? { grantedScope: params.scope } : {}),
    };
}

export interface TokenExchangeResult {
    accessToken: string;
    refreshToken?: string;
    idToken?: string;
    tokenType: string;
    expiresIn?: number;
    scopes: string[];
    scopesProvided: boolean;
}

function parseTokenResponse(body: Record<string, unknown>): TokenExchangeResult {
    if (typeof body.error === 'string' && body.error !== '') {
        throw new OauthError(body.error, typeof body.error_description === 'string' ? body.error_description : body.error);
    }
    if (typeof body.access_token !== 'string' || body.access_token === '') {
        throw new OauthError('invalid_token_response', 'the token endpoint response carries no access token');
    }
    const scopes = typeof body.scope === 'string'
        ? body.scope.split(' ').filter(part => part !== '')
        : [];
    return {
        accessToken: body.access_token,
        ...(typeof body.refresh_token === 'string' && body.refresh_token !== '' ? { refreshToken: body.refresh_token } : {}),
        ...(typeof body.id_token === 'string' && body.id_token !== '' ? { idToken: body.id_token } : {}),
        tokenType: typeof body.token_type === 'string' ? body.token_type : 'Bearer',
        ...(typeof body.expires_in === 'number' ? { expiresIn: body.expires_in } : {}),
        scopes,
        scopesProvided: typeof body.scope === 'string',
    };
}

async function readErrorBody(response: Response): Promise<string> {
    try {
        const text = await response.text();
        return text.length > 0 ? text.slice(0, 500) : '';
    } catch {
        return '';
    }
}

async function postTokenRequest(form: Record<string, string>, fetchFn: typeof fetch): Promise<TokenExchangeResult> {
    let response: Response;
    try {
        response = await fetchFn(TOKEN_URL, {
            signal: AbortSignal.timeout(OAUTH_TIMEOUT_MS),
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams(form).toString(),
        });
    } catch (error) {
        throw new OauthError('network_error', `the token endpoint request failed: ${(error as Error).message}`);
    }
    let body: unknown;
    try {
        body = await response.json();
    } catch {
        throw new OauthError('invalid_token_response', `the token endpoint returned non-JSON (status ${response.status})`);
    }
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        throw new OauthError('invalid_token_response', 'the token endpoint returned an invalid object');
    }
    if (!response.ok) {
        const errorBody = body as Record<string, unknown>;
        const code = typeof errorBody.error === 'string' ? errorBody.error : `http_${response.status}`;
        const description = typeof errorBody.error_description === 'string' ? errorBody.error_description : '';
        throw new OauthError(code, description || `the token endpoint rejected the request (status ${response.status})`);
    }
    return parseTokenResponse(body as Record<string, unknown>);
}

export async function exchangeAuthorizationCode(options: {
    code: string;
    clientId: string;
    redirectUri: string;
    codeVerifier: string;
    fetchFn: typeof fetch;
}): Promise<TokenExchangeResult> {
    return postTokenRequest({
        grant_type: 'authorization_code',
        code: options.code,
        client_id: options.clientId,
        code_verifier: options.codeVerifier,
        redirect_uri: options.redirectUri,
        resource: OPENAI_RESOURCE,
    }, options.fetchFn);
}

export async function refreshAccessToken(options: {
    refreshToken: string;
    clientId: string;
    fetchFn: typeof fetch;
}): Promise<TokenExchangeResult> {
    return postTokenRequest({
        grant_type: 'refresh_token',
        refresh_token: options.refreshToken,
        client_id: options.clientId,
        resource: OPENAI_RESOURCE,
    }, options.fetchFn);
}

export function hasPlanUsageScope(grantedScopes: string[]): boolean {
    return grantedScopes.includes(PLAN_USAGE_SCOPE);
}

// --- ID-token validation ---------------------------------------------------

interface JwtParts {
    header: Record<string, unknown>;
    payload: Record<string, unknown>;
    signatureB64: string;
    signingInput: string;
}

function splitJwt(token: string, label: string): JwtParts {
    const parts = token.split('.');
    if (parts.length !== 3) {
        throw new OauthError('invalid_id_token', `${label} is not a compact JWT`);
    }
    const decode = (segment: string): Record<string, unknown> => {
        try {
            return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8')) as Record<string, unknown>;
        } catch {
            throw new OauthError('invalid_id_token', `${label} has an undecodable segment`);
        }
    };
    return {
        header: decode(parts[0]),
        payload: decode(parts[1]),
        signatureB64: parts[2],
        signingInput: `${parts[0]}.${parts[1]}`,
    };
}

export interface JwkSet {
    keys: Record<string, unknown>[];
}

export interface IdTokenClaims {
    subject: string;
    issuer: string;
    email?: string;
}

// Verifies the ID token signature against the supplied JWKS and checks
// issuer, audience (the issued client id), expiry and the nonce saved for
// this attempt. The verified `sub` becomes the account identity.
export function validateIdToken(options: {
    idToken: string;
    jwks: JwkSet;
    expectedClientId: string;
    expectedIssuer: string;
    expectedNonce: string;
    now: Date;
    label?: string;
}): IdTokenClaims {
    const label = options.label ?? 'the ID token';
    const parts = splitJwt(options.idToken, label);
    if (parts.header.alg !== 'RS256') {
        throw new OauthError('invalid_id_token', `${label} uses unsupported algorithm '${String(parts.header.alg)}'`);
    }
    const kid = typeof parts.header.kid === 'string' ? parts.header.kid : undefined;
    const jwk = options.jwks.keys.find(key => (kid === undefined ? true : key.kid === kid));
    if (!jwk) {
        throw new OauthError('invalid_id_token', `${label} is signed by an unknown key`);
    }
    let key: KeyObject;
    try {
        key = createPublicKey({ key: jwk as never, format: 'jwk' });
    } catch {
        throw new OauthError('invalid_id_token', `${label} references an unusable signing key`);
    }
    const signature = Buffer.from(parts.signatureB64, 'base64url');
    const valid = cryptoVerify('RSA-SHA256', Buffer.from(parts.signingInput), key, signature);
    if (!valid) {
        throw new OauthError('invalid_id_token', `${label} signature verification failed`);
    }

    const claims = parts.payload;
    if (claims.iss !== options.expectedIssuer) {
        throw new OauthError('invalid_id_token', `${label} issuer '${String(claims.iss)}' is not the expected issuer`);
    }
    const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!audience.includes(options.expectedClientId)) {
        throw new OauthError('invalid_id_token', `${label} audience does not include the issued client id`);
    }
    if (typeof claims.exp !== 'number' || claims.exp * 1000 <= options.now.getTime() - 60_000) {
        throw new OauthError('invalid_id_token', `${label} is expired`);
    }
    if (claims.nonce !== options.expectedNonce) {
        throw new OauthError('invalid_id_token', `${label} nonce does not match this authorization attempt`);
    }
    if (typeof claims.sub !== 'string' || claims.sub === '') {
        throw new OauthError('invalid_id_token', `${label} carries no subject`);
    }
    return {
        subject: claims.sub,
        issuer: String(claims.iss),
        ...(typeof claims.email === 'string' ? { email: claims.email } : {}),
    };
}

// Fetches OpenAI's published JWKS through the discovery document. Injectable
// fetch keeps tests offline.
export async function fetchJwks(fetchFn: typeof fetch): Promise<JwkSet> {
    let discovery: Response;
    try {
        discovery = await fetchFn(OPENAI_DISCOVERY_URL, { signal: AbortSignal.timeout(OAUTH_TIMEOUT_MS) });
    } catch (error) {
        throw new OauthError('network_error', `the OpenAI discovery request failed: ${(error as Error).message}`);
    }
    if (!discovery.ok) {
        throw new OauthError('network_error', `the OpenAI discovery request failed (status ${discovery.status})`);
    }
    let document: Record<string, unknown>;
    try {
        document = (await discovery.json()) as Record<string, unknown>;
    } catch {
        throw new OauthError('network_error', 'the OpenAI discovery document is not valid JSON');
    }
    if (typeof document.jwks_uri !== 'string') {
        throw new OauthError('network_error', 'the OpenAI discovery document carries no jwks_uri');
    }
    let jwksResponse: Response;
    try {
        jwksResponse = await fetchFn(document.jwks_uri, { signal: AbortSignal.timeout(OAUTH_TIMEOUT_MS) });
    } catch (error) {
        throw new OauthError('network_error', `the JWKS request failed: ${(error as Error).message}`);
    }
    if (!jwksResponse.ok) {
        throw new OauthError('network_error', `the JWKS request failed (status ${jwksResponse.status})`);
    }
    const jwks = (await jwksResponse.json()) as Record<string, unknown>;
    if (!Array.isArray(jwks.keys)) {
        throw new OauthError('network_error', 'the JWKS response carries no keys array');
    }
    return { keys: jwks.keys as Record<string, unknown>[] };
}


// Use the issuer's advertised endpoint. Send a credential only to the same
// HTTPS origin as the discovery document and stop waiting after a timeout.
export async function revokeRefreshToken(options: {
    refreshToken: string;
    clientId: string;
    fetchFn: typeof fetch;
}): Promise<boolean> {
    const signal = AbortSignal.timeout(OAUTH_TIMEOUT_MS);
    try {
        const discovery = await options.fetchFn(OPENAI_DISCOVERY_URL, { signal, redirect: 'error' });
        if (!discovery.ok) return false;
        const { revocation_endpoint } = await discovery.json() as { revocation_endpoint?: unknown };
        if (typeof revocation_endpoint !== 'string' || new URL(revocation_endpoint).origin !== OPENAI_ISSUER) {
            return false;
        }
        const response = await options.fetchFn(revocation_endpoint, {
            method: 'POST',
            signal,
            redirect: 'error',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                token: options.refreshToken,
                token_type_hint: 'refresh_token',
                client_id: options.clientId,
            }).toString(),
        });
        return response.status === 200;
    } catch {
        return false;
    }
}
