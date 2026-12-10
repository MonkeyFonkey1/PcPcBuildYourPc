// Sign in with ChatGPT connection lifecycle for the local demo
// (Chapter 9 prompt 2).
//
// Owns everything the OAuth flow needs across sign-in attempts: the stable
// per-host `ext_agent_host_id`, the pending authorization attempt (state,
// nonce, PKCE verifier, redirect URI), the issued dynamic client id per
// account, ID-token and granted-scope validation, server-side credential
// persistence, refresh on expiry, and revocation handling. The ChatGPT
// connection is deliberately separate from app sign-in: app sessions and
// saved builds keep their own identity and lifecycle.

import { promises as fs } from 'fs';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'path';
import {
    ChatGptCredentialRecord,
    findLatestConnection,
    loadConnections,
    saveConnections,
    upsertConnection,
} from './connectionStore';
import {
    CHATGPT_CALLBACK_PATH,
    DYNAMIC_REGISTRATION_CLIENT_ID,
    OPENAI_ISSUER,
    OauthError,
    buildAuthorizationUrl,
    exchangeAuthorizationCode,
    fetchJwks,
    generateHostId,
    generateNonce,
    generatePkce,
    generateState,
    hasPlanUsageScope,
    isTerminalRefreshErrorCode,
    parseCallback,
    refreshAccessToken,
    revokeRefreshToken,
    validateIdToken,
} from './oauthClient';

export const AGENT_NAME_HINT = 'PcPcBuildYourPC';

export class ChatGptConnectionError extends Error {
    readonly code: 'not_connected' | 'plan_consent_declined' | 'reauthorization_required' | 'oauth_error';

    constructor(code: ChatGptConnectionError['code'], message: string) {
        super(message);
        this.name = new.target.name;
        this.code = code;
    }
}

export interface ConnectionStatus {
    connected: boolean;
    planUsageEnabled: boolean;
    email?: string;
    // Expiry of the current access token, when connected.
    accessTokenExpiresAtMs?: number;
}

interface PendingAuthorization {
    state: string;
    nonce: string;
    codeVerifier: string;
    redirectUri: string;
    // The saved issued client id, or the dynamic registration entrypoint on
    // first sign-in.
    clientId: string;
    subject?: string;
    expiresAtMs: number;
}

export interface StartAuthorizationResult {
    authorizationUrl: string;
    redirectUri: string;
    isNewRegistration: boolean;
}

export interface CompletedConnectionSummary {
    email?: string;
    subject: string;
    clientId: string;
    planUsageEnabled: boolean;
}

export interface ChatGptConnectionManager {
    getHostId(): Promise<string>;
    startAuthorization(options?: { requestPlanConsent: boolean }): Promise<StartAuthorizationResult>;
    completeAuthorization(params: Record<string, string>): Promise<CompletedConnectionSummary>;
    getStatus(): Promise<ConnectionStatus>;
    // Returns a non-expired access token, refreshing first when needed.
    getValidAccessToken(): Promise<{ accessToken: string; model?: string }>;
    disconnect(): Promise<{ remoteRevocationConfirmed: boolean | null }>;
}

export interface ConnectionManagerOptions {
    credentialsPath: string;
    // Loopback callback used by the local flow, e.g. http://127.0.0.1:1455/auth/callback.
    redirectUri: string;
    model?: string;
    fetchFn?: typeof fetch;
    now?: () => Date;
}

// Refresh slightly before expiry so in-flight inference never uses a token
// that expires mid-request.
const EXPIRY_SKEW_MS = 60_000;
const AUTHORIZATION_LIFETIME_MS = 10 * 60_000;

function clearCredentials(record: ChatGptCredentialRecord): ChatGptCredentialRecord {
    const { idToken, accessToken, refreshToken, expiresAtMs, ...registration } = record;
    return { ...registration, scopes: [] };
}

function defaultRedirectUri(): string {
    return `http://127.0.0.1:1455${CHATGPT_CALLBACK_PATH}`;
}

export function createChatGptConnectionManager(options: ConnectionManagerOptions): ChatGptConnectionManager {
    const credentialsPath = options.credentialsPath;
    const redirectUri = options.redirectUri ?? defaultRedirectUri();
    const fetchFn = options.fetchFn ?? fetch;
    const now = options.now ?? (() => new Date());
    const hostIdPath = `${credentialsPath}.host-id`;
    let pending: PendingAuthorization | null = null;
    // The local app owns one manager. Serialize token rotation and credential
    // writes so a refresh cannot restore a session after disconnect.
    let connectionOperation: Promise<unknown> = Promise.resolve();
    let disconnectGeneration = 0;
    function serialize<T>(operation: () => Promise<T>): Promise<T> {
        const result = connectionOperation.then(operation);
        connectionOperation = result.catch(() => undefined);
        return result;
    }

    async function getHostId(): Promise<string> {
        try {
            const existing = (await fs.readFile(hostIdPath, 'utf8')).trim();
            if (existing !== '') return existing;
        } catch {
            // first sign-in on this host
        }
        const hostId = generateHostId();
        await fs.mkdir(path.dirname(hostIdPath), { recursive: true });
        await fs.writeFile(hostIdPath, `${hostId}\n`, { mode: 0o600 });
        return hostId;
    }

    async function startAuthorization(requestPlanConsent = false): Promise<StartAuthorizationResult> {
        const connections = await loadConnections(credentialsPath);
        const existing = findLatestConnection(connections);
        const clientId = existing?.clientId ?? DYNAMIC_REGISTRATION_CLIENT_ID;
        const isNewRegistration = clientId === DYNAMIC_REGISTRATION_CLIENT_ID;
        const { verifier, challenge } = generatePkce();
        const state = generateState();
        const nonce = generateNonce();
        const hostId = await getHostId();
        const authorizationUrl = buildAuthorizationUrl({
            clientId,
            redirectUri,
            extAgentHostId: hostId,
            state,
            nonce,
            codeChallenge: challenge,
            requestPlanConsent: !isNewRegistration && requestPlanConsent,
            // Registration metadata only on the initial registration request.
            ...(isNewRegistration ? { agentNameHint: AGENT_NAME_HINT } : {}),
            ...(existing?.idToken !== undefined ? { idTokenHint: existing.idToken } : {}),
            ...(existing?.email !== undefined ? { loginHint: existing.email } : {}),
        });
        pending = {
            state, nonce, codeVerifier: verifier, redirectUri, clientId,
            subject: existing?.subject,
            expiresAtMs: now().getTime() + AUTHORIZATION_LIFETIME_MS,
        };
        return { authorizationUrl, redirectUri, isNewRegistration };
    }

    async function completeAuthorization(params: Record<string, string>): Promise<CompletedConnectionSummary> {
        if (!pending || pending.expiresAtMs <= now().getTime()) {
            throw new ChatGptConnectionError('oauth_error', 'no authorization attempt is pending');
        }
        const attempt = pending;
        const parsed = parseCallback(params, attempt.state);
        if (parsed.kind === 'invalid') {
            throw new ChatGptConnectionError('oauth_error', parsed.error);
        }
        pending = null;
        if (parsed.kind === 'denied') {
            throw new ChatGptConnectionError('oauth_error', `the authorization was denied: ${parsed.error}`);
        }
        // A new registration must return the issued client id; reauthorization
        // keeps the saved one. A mismatched client id is rejected rather than
        // replacing the registration.
        let clientId: string;
        if (parsed.clientId === DYNAMIC_REGISTRATION_CLIENT_ID) {
            throw new ChatGptConnectionError('oauth_error', 'the callback did not supply an issued client id');
        }
        if (parsed.clientId !== undefined) {
            if (attempt.clientId !== DYNAMIC_REGISTRATION_CLIENT_ID && parsed.clientId !== attempt.clientId) {
                throw new ChatGptConnectionError('oauth_error', 'the callback returned a different client id than the pending attempt');
            }
            clientId = parsed.clientId;
        } else {
            if (attempt.clientId === DYNAMIC_REGISTRATION_CLIENT_ID) {
                throw new ChatGptConnectionError('oauth_error', 'the registration callback carries no issued client id');
            }
            clientId = attempt.clientId;
        }

        const tokens = await exchangeAuthorizationCode({
            code: parsed.code,
            clientId,
            redirectUri: attempt.redirectUri,
            codeVerifier: attempt.codeVerifier,
            fetchFn,
        });
        if (tokens.idToken === undefined) {
            throw new ChatGptConnectionError('oauth_error', 'the token response carries no ID token');
        }
        const jwks = await fetchJwks(fetchFn);
        const claims = validateIdToken({
            idToken: tokens.idToken,
            jwks,
            expectedClientId: clientId,
            expectedIssuer: OPENAI_ISSUER,
            expectedNonce: attempt.nonce,
            now: now(),
        });

        if (attempt.subject !== undefined && claims.subject !== attempt.subject) {
            throw new ChatGptConnectionError('oauth_error', 'the ChatGPT account differs from the selected registration');
        }
        const grantedScopes = tokens.scopes;
        const planUsageEnabled = hasPlanUsageScope(grantedScopes);
        const hostId = await getHostId();
        const nowMs = now().getTime();
        const record: ChatGptCredentialRecord = {
            subject: claims.subject,
            issuer: claims.issuer,
            clientId,
            extAgentHostId: hostId,
            ...(claims.email !== undefined ? { email: claims.email } : {}),
            idToken: tokens.idToken,
            accessToken: tokens.accessToken,
            ...(tokens.refreshToken !== undefined ? { refreshToken: tokens.refreshToken } : {}),
            tokenType: tokens.tokenType,
            ...(tokens.expiresIn !== undefined ? { expiresAtMs: nowMs + tokens.expiresIn * 1000 } : {}),
            scopes: grantedScopes,
            savedAt: new Date(nowMs).toISOString(),
        };
        const connections = await loadConnections(credentialsPath);
        await saveConnections(credentialsPath, upsertConnection(connections, record));
        return {
            ...(claims.email !== undefined ? { email: claims.email } : {}),
            subject: claims.subject,
            clientId,
            planUsageEnabled,
        };
    }

    async function getValidAccessToken(): Promise<{ accessToken: string; model?: string }> {
        const connections = await loadConnections(credentialsPath);
        const record = findLatestConnection(connections);
        if (!record || record.accessToken === undefined) {
            throw new ChatGptConnectionError('not_connected', 'no ChatGPT connection has been authorized yet');
        }
        if (!hasPlanUsageScope(record.scopes)) {
            throw new ChatGptConnectionError('plan_consent_declined', 'the ChatGPT connection did not grant plan usage');
        }
        const expired = record.expiresAtMs !== undefined
            && record.expiresAtMs - EXPIRY_SKEW_MS <= now().getTime();
        if (!expired) {
            return { accessToken: record.accessToken, ...(options.model !== undefined ? { model: options.model } : {}) };
        }
        if (record.refreshToken === undefined) {
            // Without a refresh token the connection cannot be renewed.
            throw new ChatGptConnectionError('reauthorization_required', 'the ChatGPT access token expired and no refresh token is stored');
        }
        try {
            const refreshed = await refreshAccessToken({
                refreshToken: record.refreshToken,
                clientId: record.clientId,
                fetchFn,
            });
            const nowMs = now().getTime();
            const updated: ChatGptCredentialRecord = {
                ...record,
                accessToken: refreshed.accessToken,
                // Replace the rotating refresh token together with the access
                // token, per the token reference.
                ...(refreshed.refreshToken !== undefined ? { refreshToken: refreshed.refreshToken } : {}),
                ...(refreshed.idToken !== undefined ? { idToken: refreshed.idToken } : {}),
                tokenType: refreshed.tokenType,
                ...(refreshed.expiresIn !== undefined ? { expiresAtMs: nowMs + refreshed.expiresIn * 1000 } : {}),
                scopes: refreshed.scopesProvided ? refreshed.scopes : record.scopes,
                savedAt: new Date(nowMs).toISOString(),
            };
            await saveConnections(credentialsPath, upsertConnection(connections, updated));
            if (!hasPlanUsageScope(updated.scopes)) {
                throw new ChatGptConnectionError('plan_consent_declined', 'the refreshed ChatGPT connection lacks plan usage permission');
            }
            return { accessToken: refreshed.accessToken, ...(options.model !== undefined ? { model: options.model } : {}) };
        } catch (error) {
            if (error instanceof OauthError && isTerminalRefreshErrorCode(error.code)) {
                // Revoked or otherwise unusable tokens: stop using them and ask
                // the user to sign in again. Do not erase credentials on
                // transient network failures.
                await saveConnections(credentialsPath, upsertConnection(connections, clearCredentials(record)));
                throw new ChatGptConnectionError('reauthorization_required', 'the ChatGPT connection was revoked or expired; sign in again');
            }
            throw error;
        }
    }

    async function getStatus(): Promise<ConnectionStatus> {
        const connections = await loadConnections(credentialsPath);
        const record = findLatestConnection(connections);
        if (!record || record.accessToken === undefined) {
            return { connected: false, planUsageEnabled: false };
        }
        return {
            connected: true,
            planUsageEnabled: hasPlanUsageScope(record.scopes),
            ...(record.email !== undefined ? { email: record.email } : {}),
            ...(record.expiresAtMs !== undefined ? { accessTokenExpiresAtMs: record.expiresAtMs } : {}),
        };
    }

    async function disconnect(): Promise<{ remoteRevocationConfirmed: boolean | null }> {
        pending = null;
        const connections = await loadConnections(credentialsPath);
        const record = findLatestConnection(connections);
        if (!record || record.accessToken === undefined) return { remoteRevocationConfirmed: null };

        await saveConnections(credentialsPath, upsertConnection(connections, clearCredentials(record)));
        if (!record.refreshToken) return { remoteRevocationConfirmed: null };
        const options = { refreshToken: record.refreshToken, clientId: record.clientId, fetchFn };
        const revoked = await revokeRefreshToken(options);
        if (revoked) return { remoteRevocationConfirmed: true };
        await delay(200);
        return { remoteRevocationConfirmed: await revokeRefreshToken(options) };
    }

    return {
        getHostId: () => serialize(getHostId),
        startAuthorization: (options) => serialize(() => startAuthorization(options?.requestPlanConsent)),
        completeAuthorization: (params) => serialize(() => completeAuthorization(params)),
        getStatus: () => serialize(getStatus),
        getValidAccessToken: () => {
            const generation = disconnectGeneration;
            return serialize(async () => {
                const token = await getValidAccessToken();
                if (generation !== disconnectGeneration) {
                    throw new ChatGptConnectionError('not_connected', 'the ChatGPT connection was disconnected');
                }
                return token;
            });
        },
        disconnect: () => {
            disconnectGeneration += 1;
            return serialize(disconnect);
        },
    };
}
