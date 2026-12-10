// Server-side credential store for Sign in with ChatGPT connections
// (Chapter 9 prompt 2).
//
// Per the official local-integration guide, each issued client id and its
// verified account identity get one protected record, persisted so the app
// can resume and refresh after restart. Tokens never leave the server: the
// browser callback only carries a code, and the frontend is never told any
// credential value. Records are written atomically with owner-only
// permissions and are never logged.

import { randomUUID } from 'node:crypto';
import { promises as fs } from 'fs';
import path from 'path';

export interface ChatGptCredentialRecord {
    // Verified ID-token subject: the account identity.
    subject: string;
    issuer: string;
    // The issued dynamic-client id from the registration callback; never
    // 'dynamic_agent_client' itself.
    clientId: string;
    extAgentHostId: string;
    email?: string;
    // Retained so a later sign-in can send id_token_hint.
    idToken?: string;
    accessToken?: string;
    refreshToken?: string;
    tokenType: string;
    expiresAtMs?: number;
    scopes: string[];
    savedAt: string;
}

interface CredentialFile {
    version: 1;
    connections: ChatGptCredentialRecord[];
}

const FILE_VERSION = 1;

export class ChatGptCredentialStoreError extends Error {
    constructor(message: string) {
        super(message);
        this.name = new.target.name;
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseRecord(value: unknown): ChatGptCredentialRecord | null {
    if (!isRecord(value)) return null;
    if (typeof value.subject !== 'string' || value.subject === '') return null;
    if (typeof value.clientId !== 'string' || value.clientId === '') return null;
    if (typeof value.issuer !== 'string' || value.issuer === '') return null;
    if (typeof value.extAgentHostId !== 'string' || value.extAgentHostId === '') return null;
    if (typeof value.tokenType !== 'string') return null;
    if (!Array.isArray(value.scopes) || value.scopes.some(scope => typeof scope !== 'string')) return null;
    return {
        subject: value.subject,
        clientId: value.clientId,
        issuer: value.issuer,
        extAgentHostId: value.extAgentHostId,
        ...(typeof value.email === 'string' ? { email: value.email } : {}),
        ...(typeof value.idToken === 'string' ? { idToken: value.idToken } : {}),
        ...(typeof value.accessToken === 'string' ? { accessToken: value.accessToken } : {}),
        ...(typeof value.refreshToken === 'string' ? { refreshToken: value.refreshToken } : {}),
        tokenType: value.tokenType,
        ...(typeof value.expiresAtMs === 'number' ? { expiresAtMs: value.expiresAtMs } : {}),
        scopes: value.scopes as string[],
        ...(typeof value.savedAt === 'string' ? { savedAt: value.savedAt } : { savedAt: '' }),
    };
}

export function parseCredentialFile(raw: string): ChatGptCredentialRecord[] {
    if (raw.trim() === '') return [];
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        throw new ChatGptCredentialStoreError('the ChatGPT credential file is not valid JSON');
    }
    if (!isRecord(parsed)) {
        throw new ChatGptCredentialStoreError('the ChatGPT credential file must contain an object');
    }
    const connections = parsed.connections;
    if (!Array.isArray(connections)) {
        throw new ChatGptCredentialStoreError('the ChatGPT credential file must contain a connections array');
    }
    const records: ChatGptCredentialRecord[] = [];
    for (const entry of connections) {
        const record = parseRecord(entry);
        if (record) records.push(record);
    }
    return records;
}

export async function loadConnections(filePath: string): Promise<ChatGptCredentialRecord[]> {
    let raw: string;
    try {
        raw = await fs.readFile(filePath, 'utf8');
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
        throw new ChatGptCredentialStoreError('the ChatGPT credential file could not be read');
    }
    return parseCredentialFile(raw);
}

// Atomic write: temp file in the same directory, then rename, then enforce
// owner-only permissions. The credential file is never committed or logged.
export async function saveConnections(filePath: string, connections: ChatGptCredentialRecord[]): Promise<void> {
    const file: CredentialFile = { version: FILE_VERSION, connections };
    const directory = path.dirname(filePath);
    await fs.mkdir(directory, { recursive: true });
    const tempPath = path.join(directory, `.${path.basename(filePath)}.${randomUUID()}.tmp`);
    const body = `${JSON.stringify(file, null, 2)}\n`;
    try {
        await fs.writeFile(tempPath, body, { mode: 0o600, flag: 'wx' });
        await fs.rename(tempPath, filePath);
        await fs.chmod(filePath, 0o600);
    } finally {
        await fs.rm(tempPath, { force: true }).catch(() => undefined);
    }
}

export function upsertConnection(connections: ChatGptCredentialRecord[], record: ChatGptCredentialRecord): ChatGptCredentialRecord[] {
    const index = connections.findIndex(existing =>
        existing.clientId === record.clientId && existing.subject === record.subject
    );
    const next = [...connections];
    if (index >= 0) next[index] = record;
    else next.push(record);
    return next;
}

export function findLatestConnection(connections: ChatGptCredentialRecord[]): ChatGptCredentialRecord | null {
    if (connections.length === 0) return null;
    // Keep the most recent registration selected after disconnect so
    // reconnect can reuse its client ID without switching accounts.
    return connections.reduce((latest, record) => (record.savedAt >= latest.savedAt ? record : latest));
}
