import OpenAI from 'openai';
import { getConfig } from '../../config/env';

// OpenAI-specific client handling. Everything provider-shaped lives here;
// services only see the exported request functions in openaiService.
// A missing key is a deliberate, free local state: no request is attempted
// and the caller receives OpenAIConfigurationError.

export class OpenAIConfigurationError extends Error {
    constructor() {
        super('OPENAI_API_KEY is missing. AI build generation is unavailable.');
        this.name = 'OpenAIConfigurationError';
    }
}

let openai: OpenAI | null = null;

export function getOpenAIClient(): OpenAI {
    const apiKey = getConfig().openaiApiKey;
    if (!apiKey) throw new OpenAIConfigurationError();

    openai ??= new OpenAI({ apiKey });
    return openai;
}
