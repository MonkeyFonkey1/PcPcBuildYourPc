import dotenv from 'dotenv';

dotenv.config();

export interface AppConfig {
    port: number;
    frontendOrigins: string[];
    mongoUri?: string;
    // Chapter 5 import/refresh settings. Everything is optional with safe
    // defaults; live jobs stay disabled until explicitly enabled.
    importJobsEnabled: boolean;
    offerFreshnessHours: number;
    offerRefreshCron: string;
    offerRefreshDelayMs: number;
    icecatBaseUrl: string;
    icecatUsername?: string;
    icecatPassword?: string;
    evomagAllowedHosts: string[];
    evomagRequestDelayMs: number;
    evomagTimeoutMs: number;
    evomagMaxResponseBytes: number;
    // Chapter 9 AI intake. AI stays off until explicitly enabled, and the
    // ChatGPT connection carries no configured secret: Sign in with ChatGPT
    // dynamic registration issues the client id during the local OAuth flow.
    aiIntakeEnabled: boolean;
    chatgptCredentialsPath: string;
    chatgptModel?: string;
    chatgptInferenceTimeoutMs: number;
}

export class ConfigurationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'ConfigurationError';
    }
}

const DEFAULT_PORT = 3000;
const DEFAULT_FRONTEND_ORIGIN = 'http://localhost:5173';
const DEFAULT_OFFER_FRESHNESS_HOURS = 48;
const DEFAULT_OFFER_REFRESH_CRON = '5 * * * *';
const DEFAULT_OFFER_REFRESH_DELAY_MS = 1500;
const DEFAULT_ICECAT_BASE_URL = 'https://live.icecat.biz/api';
const DEFAULT_EVOMAG_ALLOWED_HOSTS = 'www.evomag.ro';
const DEFAULT_EVOMAG_TIMEOUT_MS = 20000;
const DEFAULT_EVOMAG_MAX_RESPONSE_BYTES = 3_000_000;
// Owner-only credential file for the server-side ChatGPT connection store.
const DEFAULT_CHATGPT_CREDENTIALS_PATH = '.runtime/chatgpt-credentials.json';
const DEFAULT_CHATGPT_INFERENCE_TIMEOUT_MS = 60_000;

function parseBooleanFlag(raw: string | undefined, name: string): boolean {
    const value = raw?.trim().toLowerCase();
    if (value === undefined || value === '') return false;
    if (value === 'true' || value === '1' || value === 'yes') return true;
    if (value === 'false' || value === '0' || value === 'no') return false;
    throw new ConfigurationError(`${name} accepts true or false, received "${raw}".`);
}

function parsePositiveInt(raw: string | undefined, name: string, fallback: number): number {
    const value = raw?.trim();
    if (!value) return fallback;
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new ConfigurationError(`${name} must be a positive integer, received "${raw}".`);
    }
    return parsed;
}

function parseCronExpression(raw: string | undefined, name: string, fallback: string): string {
    const value = raw?.trim() || fallback;
    const fields = value.split(/\s+/);
    if (fields.length !== 5) {
        throw new ConfigurationError(
            `${name} must be a five-field cron expression (minute hour day month weekday), received "${value}".`
        );
    }
    for (const field of fields) {
        if (!/^[\d*/,-]+$/.test(field)) {
            throw new ConfigurationError(`${name} contains invalid characters in field "${field}".`);
        }
    }
    return value;
}

function parseHostAllowlist(raw: string | undefined, name: string, fallback: string): string[] {
    const value = raw?.trim() || fallback;
    const hosts = value.split(',').map(host => host.trim().toLowerCase()).filter(Boolean);
    const invalid = hosts.find(host => !/^[a-z0-9.-]+$/i.test(host));
    if (invalid) {
        throw new ConfigurationError(
            `${name} must be a comma-separated list of hostnames, invalid entry: ${invalid}.`
        );
    }
    return hosts;
}

function parseUrl(raw: string | undefined, name: string, fallback: string): string {
    const value = raw?.trim() || fallback;
    const url = new URL(value); // throws on malformed input
    if (url.protocol !== 'https:' || url.search !== '' || url.hash !== '') {
        throw new ConfigurationError(
            `${name} must be an https base URL without query or hash, received "${value}".`
        );
    }
    return value.replace(/\/$/, '');
}

function parsePort(raw: string | undefined): number {
    if (raw === undefined || raw.trim() === '') {
        return DEFAULT_PORT;
    }
    const port = Number(raw);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new ConfigurationError(
            `PORT must be an integer between 1 and 65535, received "${raw}".`
        );
    }
    return port;
}

// Accepts scheme://host[:port] values and returns the normalized origin.
// A trailing slash is tolerated and normalized away; paths, query strings,
// hashes, credentials and non-HTTP schemes are rejected because CORS matches
// against exact origins and would otherwise silently never authorize a request.
export function normalizeOrigin(raw: string): string {
    const value = raw.trim();
    let url: URL;
    try {
        url = new URL(value);
    } catch {
        throw new ConfigurationError(
            'FRONTEND_ORIGIN must contain valid origins in the form scheme://host[:port], for example http://localhost:5173.'
        );
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new ConfigurationError(
            'FRONTEND_ORIGIN allows only http and https origins.'
        );
    }
    if (
        !/^https?:\/\/[^/?#\\\s]+\/?$/i.test(value) ||
        url.hostname.includes('*') ||
        (url.pathname !== '/' && url.pathname !== '') ||
        url.search !== '' ||
        url.hash !== '' ||
        url.username !== '' ||
        url.password !== ''
    ) {
        throw new ConfigurationError(
            'FRONTEND_ORIGIN must not include paths, queries, hashes, credentials or wildcard hosts. Configure the origin only, for example https://pcpc.example.com.'
        );
    }
    return url.origin;
}

function parseFrontendOrigins(raw: string | undefined): string[] {
    const value = raw?.trim();
    if (!value) {
        return [DEFAULT_FRONTEND_ORIGIN];
    }
    const entries = value
        .split(',')
        .map((origin) => origin.trim())
        .filter((origin) => origin.length > 0);
    if (entries.length === 0) {
        throw new ConfigurationError(
            'FRONTEND_ORIGIN is set but contains no origins. List one or more comma-separated origins, or remove the variable to use the default.'
        );
    }
    if (entries.includes('*')) {
        throw new ConfigurationError(
            'FRONTEND_ORIGIN must list explicit origins; "*" is not allowed because requests are sent with credentials.'
        );
    }
    const origins = entries.map(normalizeOrigin);
    if (new Set(origins).size !== origins.length) {
        throw new ConfigurationError(
            'FRONTEND_ORIGIN lists the same origin more than once after normalization. Remove the duplicate entries.'
        );
    }
    return origins;
}

function parseMongoUri(raw: string | undefined): string | undefined {
    return raw?.trim() || undefined;
}

// The credential store path is app-relative (never absolute system paths in
// config) and must not be empty; traversal out of the project is allowed only
// for explicit owner configuration, so only basic sanity is enforced here.
function parseRelativePath(raw: string | undefined, name: string, fallback: string): string {
    const value = raw?.trim() || fallback;
    if (value.includes('\u0000')) {
        throw new ConfigurationError(`${name} must be a usable file path.`);
    }
    return value;
}

// Pure so tests can cover valid, default and invalid values without mutating process.env.
export function parseConfig(env: NodeJS.ProcessEnv): AppConfig {
    return {
        port: parsePort(env.PORT),
        frontendOrigins: parseFrontendOrigins(env.FRONTEND_ORIGIN),
        mongoUri: parseMongoUri(env.MONGO_URI),
        importJobsEnabled: parseBooleanFlag(env.IMPORT_JOBS_ENABLED, 'IMPORT_JOBS_ENABLED'),
        offerFreshnessHours: parsePositiveInt(env.OFFER_FRESHNESS_HOURS, 'OFFER_FRESHNESS_HOURS', DEFAULT_OFFER_FRESHNESS_HOURS),
        offerRefreshCron: parseCronExpression(env.OFFER_REFRESH_CRON, 'OFFER_REFRESH_CRON', DEFAULT_OFFER_REFRESH_CRON),
        offerRefreshDelayMs: parsePositiveInt(env.OFFER_REFRESH_DELAY_MS, 'OFFER_REFRESH_DELAY_MS', DEFAULT_OFFER_REFRESH_DELAY_MS),
        icecatBaseUrl: parseUrl(env.ICECAT_BASE_URL, 'ICECAT_BASE_URL', DEFAULT_ICECAT_BASE_URL),
        icecatUsername: env.ICECAT_USERNAME?.trim() || undefined,
        icecatPassword: env.ICECAT_PASSWORD?.trim() || undefined,
        evomagAllowedHosts: parseHostAllowlist(env.EVOMAG_ALLOWED_HOSTS, 'EVOMAG_ALLOWED_HOSTS', DEFAULT_EVOMAG_ALLOWED_HOSTS),
        evomagRequestDelayMs: parsePositiveInt(env.EVOMAG_REQUEST_DELAY_MS, 'EVOMAG_REQUEST_DELAY_MS', DEFAULT_OFFER_REFRESH_DELAY_MS),
        evomagTimeoutMs: parsePositiveInt(env.EVOMAG_TIMEOUT_MS, 'EVOMAG_TIMEOUT_MS', DEFAULT_EVOMAG_TIMEOUT_MS),
        evomagMaxResponseBytes: parsePositiveInt(env.EVOMAG_MAX_RESPONSE_BYTES, 'EVOMAG_MAX_RESPONSE_BYTES', DEFAULT_EVOMAG_MAX_RESPONSE_BYTES),
        aiIntakeEnabled: parseBooleanFlag(env.AI_INTAKE_ENABLED, 'AI_INTAKE_ENABLED'),
        chatgptCredentialsPath: parseRelativePath(env.CHATGPT_CREDENTIALS_PATH, 'CHATGPT_CREDENTIALS_PATH', DEFAULT_CHATGPT_CREDENTIALS_PATH),
        chatgptModel: env.CHATGPT_MODEL?.trim() || undefined,
        chatgptInferenceTimeoutMs: parsePositiveInt(env.CHATGPT_INFERENCE_TIMEOUT_MS, 'CHATGPT_INFERENCE_TIMEOUT_MS', DEFAULT_CHATGPT_INFERENCE_TIMEOUT_MS),
    };
}

let cachedConfig: AppConfig | null = null;

export function getConfig(): AppConfig {
    cachedConfig ??= parseConfig(process.env);
    return cachedConfig;
}

// MongoDB is required for every data endpoint, so the database module calls this
// before connecting. Optional settings such as the AI key are absent from this check.
// Reads process.env directly so cached values from earlier calls cannot mask a change.
export function getRequiredMongoUri(): string {
    const uri = process.env.MONGO_URI?.trim();
    if (!uri) {
        throw new ConfigurationError(
            'MONGO_URI is missing. Add it to the backend .env file.'
        );
    }
    return uri;
}
