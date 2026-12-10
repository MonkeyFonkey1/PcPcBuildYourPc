import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import cors from 'cors';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
    ConfigurationError,
    getRequiredMongoUri,
    normalizeOrigin,
    parseConfig,
} from '../src/config/env';

describe('parseConfig', () => {
    it('applies documented defaults when optional values are absent', () => {
        const config = parseConfig({});

        assert.equal(config.port, 3000);
        assert.deepEqual(config.frontendOrigins, ['http://localhost:5173']);
        assert.equal(config.mongoUri, undefined);
    });

    it('reads a complete explicit configuration', () => {
        const config = parseConfig({
            PORT: '3100',
            FRONTEND_ORIGIN: 'https://pcpc.example.com, http://localhost:5173',
            MONGO_URI: 'mongodb://127.0.0.1:27017/test',
        });

        assert.equal(config.port, 3100);
        assert.deepEqual(config.frontendOrigins, [
            'https://pcpc.example.com',
            'http://localhost:5173',
        ]);
        assert.equal(config.mongoUri, 'mongodb://127.0.0.1:27017/test');
    });

    it('rejects a malformed port with a clear error', () => {
        assert.throws(
            () => parseConfig({ PORT: 'not-a-port' }),
            (error: unknown) =>
                error instanceof ConfigurationError &&
                error.message.includes('PORT must be an integer between 1 and 65535')
        );
    });

    it('rejects a wildcard frontend origin because requests carry credentials', () => {
        assert.throws(
            () => parseConfig({ FRONTEND_ORIGIN: '*' }),
            (error: unknown) =>
                error instanceof ConfigurationError &&
                error.message.includes('must list explicit origins')
        );
    });

    it('rejects an origin setting that contains no origins', () => {
        assert.throws(
            () => parseConfig({ FRONTEND_ORIGIN: ' , , ' }),
            ConfigurationError
        );
    });

    it('normalizes a trailing-slash origin so CORS authorization still matches', () => {
        const config = parseConfig({ FRONTEND_ORIGIN: 'https://pcpc.example.com/' });

        assert.deepEqual(config.frontendOrigins, ['https://pcpc.example.com']);
    });

    it('rejects an origin with a path', () => {
        assert.throws(
            () => parseConfig({ FRONTEND_ORIGIN: 'https://pcpc.example.com/app' }),
            (error: unknown) =>
                error instanceof ConfigurationError &&
                error.message.includes('Configure the origin only')
        );
    });

    it('rejects an origin with a query string, hash or credentials', () => {
        for (const value of [
            'https://pcpc.example.com/?x=1',
            'https://pcpc.example.com/#section',
            'https://user:pass@pcpc.example.com',
        ]) {
            assert.throws(
                () => parseConfig({ FRONTEND_ORIGIN: value }),
                ConfigurationError
            );
        }
    });

    it('rejects non-http origin schemes and unparseable values', () => {
        for (const value of ['ftp://pcpc.example.com', 'pcpc.example.com', 'not a url']) {
            assert.throws(
                () => parseConfig({ FRONTEND_ORIGIN: value }),
                ConfigurationError
            );
        }
    });

    it('keeps AI intake off and applies safe ChatGPT defaults when unset', () => {
        const config = parseConfig({});

        assert.equal(config.aiIntakeEnabled, false);
        assert.equal(config.chatgptCredentialsPath, '.runtime/chatgpt-credentials.json');
        assert.equal(config.chatgptModel, undefined);
        assert.equal(config.chatgptInferenceTimeoutMs, 60_000);
    });

    it('reads explicit AI intake settings', () => {
        const config = parseConfig({
            AI_INTAKE_ENABLED: 'true',
            CHATGPT_CREDENTIALS_PATH: '.runtime/test-credentials.json',
            CHATGPT_MODEL: 'gpt-6.1-sol',
            CHATGPT_INFERENCE_TIMEOUT_MS: '15000',
        });

        assert.equal(config.aiIntakeEnabled, true);
        assert.equal(config.chatgptCredentialsPath, '.runtime/test-credentials.json');
        assert.equal(config.chatgptModel, 'gpt-6.1-sol');
        assert.equal(config.chatgptInferenceTimeoutMs, 15000);
    });

    it('rejects a non-boolean AI intake flag', () => {
        assert.throws(
            () => parseConfig({ AI_INTAKE_ENABLED: 'maybe' }),
            (error: unknown) =>
                error instanceof ConfigurationError &&
                error.message.includes('AI_INTAKE_ENABLED accepts true or false')
        );
    });

    it('rejects duplicate origins after normalization', () => {
        assert.throws(
            () =>
                parseConfig({
                    FRONTEND_ORIGIN: 'https://pcpc.example.com, https://PCPC.example.com/',
                }),
            (error: unknown) =>
                error instanceof ConfigurationError &&
                error.message.includes('more than once')
        );
    });
});

describe('normalizeOrigin', () => {
    it('returns scheme://host[:port] with host casing and default ports normalized', () => {
        assert.equal(normalizeOrigin('HTTPS://PCPC.Example.COM:443'), 'https://pcpc.example.com');
        assert.equal(normalizeOrigin('http://LOCALhost:5173/'), 'http://localhost:5173');
    });

    it('rejects wildcard hosts and inputs that URL would silently repair', () => {
        for (const value of [
            'https://*.example.com',
            'https:pcpc.example.com',
            'https:///pcpc.example.com',
            'https://pcpc.example.com/a/..',
            'https://pcpc.exa\nmple.com',
            'https://pcpc.example.com\\',
        ]) {
            assert.throws(() => normalizeOrigin(value), ConfigurationError);
        }
    });

    it('does not disclose credentials or query tokens in configuration errors', () => {
        for (const value of [
            'https://user:private-value@pcpc.example.com',
            'https://user:private-value@',
            'https://pcpc.example.com/?token=private-value',
        ]) {
            assert.throws(() => normalizeOrigin(value), (error: unknown) => {
                assert.ok(error instanceof ConfigurationError);
                assert.ok(!error.message.includes('private-value'));
                return true;
            });
        }
    });

    it('authorizes a browser origin after normalizing the configured slash', () => {
        const config = parseConfig({ FRONTEND_ORIGIN: 'https://pcpc.example.com/' });
        for (const origin of ['https://pcpc.example.com', 'https://foreign.example.com']) {
            const headers = new Map<string, string | number | readonly string[]>();
            const request = { method: 'GET', headers: { origin } } as IncomingMessage;
            const response = {
                setHeader(name: string, value: string | number | readonly string[]) {
                    headers.set(name.toLowerCase(), value);
                },
                getHeader(name: string) {
                    return headers.get(name.toLowerCase());
                },
            } as ServerResponse;
            let continued = false;
            cors({ origin: config.frontendOrigins, credentials: true })(request, response, () => {
                continued = true;
            });
            assert.ok(continued);
            assert.equal(headers.get('access-control-allow-origin'),
                origin === 'https://pcpc.example.com' ? origin : undefined);
        }
    });
});

describe('getRequiredMongoUri', () => {
    it('throws a clear error when MONGO_URI is missing', () => {
        const original = process.env.MONGO_URI;
        delete process.env.MONGO_URI;
        try {
            assert.throws(
                () => getRequiredMongoUri(),
                (error: unknown) =>
                    error instanceof ConfigurationError &&
                    error.message.includes('MONGO_URI is missing')
            );
        } finally {
            if (original !== undefined) {
                process.env.MONGO_URI = original;
            }
        }
    });
});
