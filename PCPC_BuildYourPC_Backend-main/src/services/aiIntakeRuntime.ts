// Runtime wiring for AI intake (Chapter 9 prompt 3).
//
// Lazily constructs the ChatGPT connection, the intake provider adapter, the
// intake service from the backend configuration.
// Constructing never contacts the network; the first real call happens on a
// request. AI stays off unless AI_INTAKE_ENABLED is true and the owner has
// completed Sign in with ChatGPT with plan consent and a configured model.

import { getConfig } from '../config/env';
import { createChatGptConnectionManager, ChatGptConnectionManager } from '../integrations/chatgpt/connection';
import { CHATGPT_CALLBACK_PATH } from '../integrations/chatgpt/oauthClient';
import { createChatGptIntakeAdapter } from '../integrations/chatgpt/chatgptIntakeAdapter';
import { createAiIntakeService, AiIntakeService } from './aiIntakeService';
import { AiIntakeProvider } from './aiIntakeProvider';
import {
    createFixedWindowRateLimiter,
    FixedWindowRateLimiter,
} from './providerRateLimiter';

interface AiIntakeRuntime {
    connection: ChatGptConnectionManager;
    provider: AiIntakeProvider;
    intakeService: AiIntakeService;
}

let runtime: AiIntakeRuntime | null = null;

function buildRuntime(): AiIntakeRuntime {
    const config = getConfig();
    const connection = createChatGptConnectionManager({
        credentialsPath: config.chatgptCredentialsPath,
        // The loopback callback is the backend's own HTTP callback route; the
        // port is the configured backend port so the browser returns here.
        redirectUri: `http://127.0.0.1:${config.port}${CHATGPT_CALLBACK_PATH}`,
        ...(config.chatgptModel !== undefined ? { model: config.chatgptModel } : {}),
    });
    const provider = createChatGptIntakeAdapter({
        connectionManager: connection,
        ...(config.chatgptModel !== undefined ? { model: config.chatgptModel } : {}),
        timeoutMs: config.chatgptInferenceTimeoutMs,
    });
    const intakeService = createAiIntakeService({
        provider,
        enabled: config.aiIntakeEnabled,
    });
    return { connection, provider, intakeService };
}

export function getAiIntakeRuntime(): AiIntakeRuntime {
    runtime ??= buildRuntime();
    return runtime;
}

// Cap provider-bound intake calls for the local owner flow.
const INTAKE_RATE_LIMIT = { windowMs: 60_000, maxRequests: 10 };
let intakeLimiter: FixedWindowRateLimiter | null = null;

export function getIntakeRateLimiter(): FixedWindowRateLimiter {
    intakeLimiter ??= createFixedWindowRateLimiter(INTAKE_RATE_LIMIT);
    return intakeLimiter;
}

// Clears cached singletons; used by tests that patch configuration or inject
// fake providers. Never call this while requests are in flight.
export function resetAiIntakeRuntimeForTests(): void {
    runtime = null;
    intakeLimiter = null;
}
