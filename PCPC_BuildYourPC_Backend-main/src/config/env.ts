import dotenv from 'dotenv';

dotenv.config();

export interface AppConfig {
    port: number;
    frontendOrigins: string[];
    mongoUri?: string;
    openaiApiKey?: string;
    openaiModel: string;
}

export class ConfigurationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'ConfigurationError';
    }
}

const DEFAULT_PORT = 3000;
const DEFAULT_FRONTEND_ORIGIN = 'http://localhost:5173';
const DEFAULT_OPENAI_MODEL = 'gpt-3.5-turbo';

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
    let url: URL;
    try {
        url = new URL(raw);
    } catch {
        throw new ConfigurationError(
            `FRONTEND_ORIGIN contains "${raw}", which is not a valid origin. Use the full form scheme://host[:port], for example http://localhost:5173.`
        );
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new ConfigurationError(
            `FRONTEND_ORIGIN contains "${raw}", but only http and https origins are allowed.`
        );
    }
    if (
        (url.pathname !== '/' && url.pathname !== '') ||
        url.search !== '' ||
        url.hash !== '' ||
        url.username !== '' ||
        url.password !== ''
    ) {
        throw new ConfigurationError(
            `FRONTEND_ORIGIN contains "${raw}", which includes a path, query, hash or credentials. Configure the origin only, for example https://pcpc.example.com.`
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

// Pure so tests can cover valid, default and invalid values without mutating process.env.
export function parseConfig(env: NodeJS.ProcessEnv): AppConfig {
    return {
        port: parsePort(env.PORT),
        frontendOrigins: parseFrontendOrigins(env.FRONTEND_ORIGIN),
        mongoUri: parseMongoUri(env.MONGO_URI),
        openaiApiKey: env.OPENAI_API_KEY?.trim() || undefined,
        openaiModel: env.OPENAI_MODEL?.trim() || DEFAULT_OPENAI_MODEL,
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
