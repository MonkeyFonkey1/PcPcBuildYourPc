import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import {
    getRecommendedParts,
    OpenAIConfigurationError,
} from '../src/services/chatgptService';

const originalApiKey = process.env.OPENAI_API_KEY;

before(() => {
    delete process.env.OPENAI_API_KEY;
});

after(() => {
    if (originalApiKey === undefined) {
        delete process.env.OPENAI_API_KEY;
    } else {
        process.env.OPENAI_API_KEY = originalApiKey;
    }
});

describe('OpenAI service configuration', () => {
    it('fails locally without making a request when the API key is missing', async () => {
        await assert.rejects(
            () => getRecommendedParts(1000, 'gaming'),
            OpenAIConfigurationError
        );
    });
});
