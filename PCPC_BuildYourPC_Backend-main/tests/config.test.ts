import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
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
        assert.equal(config.openaiApiKey, undefined);
        assert.equal(config.openaiModel, 'gpt-3.5-turbo');
        assert.equal(config.mongoUri, undefined);
    });

    it('reads a complete explicit configuration', () => {
        const config = parseConfig({
            PORT: '3100',
            FRONTEND_ORIGIN: 'https://pcpc.example.com, http://localhost:5173',
            MONGO_URI: 'mongodb://127.0.0.1:27017/test',
            OPENAI_API_KEY: ' test-key ',
            OPENAI_MODEL: 'gpt-4o-mini',
        });

        assert.equal(config.port, 3100);
        assert.deepEqual(config.frontendOrigins, [
            'https://pcpc.example.com',
            'http://localhost:5173',
        ]);
        assert.equal(config.mongoUri, 'mongodb://127.0.0.1:27017/test');
        assert.equal(config.openaiApiKey, 'test-key');
        assert.equal(config.openaiModel, 'gpt-4o-mini');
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
