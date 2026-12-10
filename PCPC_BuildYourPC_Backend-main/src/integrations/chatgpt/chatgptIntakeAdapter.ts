// ChatGPT intake adapter (Chapter 9 prompt 2).
//
// Bridges the provider seam in `services/aiIntakeProvider.ts` to Sign in with
// ChatGPT: it checks the connection and plan consent, refreshes the access
// token when needed, sends the minimum user text and confirmed fields with
// structured-output instructions to the public Responses API, and returns the
// raw model text untouched. It never parses model output as trusted, never
// touches the catalogue, writes or selection tools, and never logs prompt
// text, model output or credentials.

import {
    AiIntakeProvider,
    AiIntakeProviderRequest,
    AiIntakeProviderResult,
} from '../../services/aiIntakeProvider';
import { ChatGptConnectionManager, ChatGptConnectionError } from './connection';
import { ResponsesInferenceError, ResponseInputMessage, runResponsesInference } from './responsesClient';

export interface ChatGptIntakeAdapterOptions {
    connectionManager: ChatGptConnectionManager;
    // Model slug from the account's catalog; required so inference is explicit.
    model?: string;
    timeoutMs: number;
    fetchFn?: typeof fetch;
}

// Structured-output instructions. They define the exact JSON envelope the
// Prompt 1 validator accepts, state that budget amounts are integer RON bani
// and must never be converted from another currency, and forbid any field
// beyond the contract.
const INTAKE_INSTRUCTIONS = [
    'You help interpret a request for a PC build budget and preferences.',
    'Answer with exactly one JSON object and nothing else.',
    'Either {"status":"ready","requirements":{"budgetBani":<positive integer>, "profile":"<optional>", "priorities":["<optional ordered>"]}}',
    'or {"status":"clarification","questions":["..."]}.',
    'budgetBani is the budget in integer RON bani (1 RON = 100 bani). If the user names another currency, never convert: ask for the amount in RON or lei.',
    'profile may be only: gaming, workstation, office, home-theater.',
    'priorities may list only, in order: price, performance, quietness, upgradability.',
    'Use clarification when the budget amount or the currency is missing or ambiguous. Keep questions to at most 3, short and specific.',
    'Never include component names, prices, session ids, locks, quotes or any field not shown above.',
].join('\n');

function buildUserContent(request: AiIntakeProviderRequest): string {
    // Minimum user text plus the server-tracked confirmed fields. Nothing
    // from interaction history is forwarded: each turn is self-contained.
    const parts: string[] = [];
    if (request.message !== undefined) parts.push(`User request: ${request.message}`);
    const confirmed = request.confirmed ?? {};
    const confirmedParts: string[] = [];
    if (confirmed.budgetConfirmed && confirmed.budgetBani !== undefined) confirmedParts.push(`budgetBani: ${confirmed.budgetBani}`);
    if (confirmed.profile !== undefined) confirmedParts.push(`profile: ${confirmed.profile}`);
    if (confirmed.priorities !== undefined) confirmedParts.push(`priorities: ${confirmed.priorities.join(', ')}`);
    if (confirmedParts.length > 0) parts.push(`Already confirmed: ${confirmedParts.join('; ')}`);
    if (request.answers !== undefined && request.answers.length > 0) {
        parts.push(`Answers to your previous questions: ${request.answers.map((answer, index) => `${index + 1}. Question: ${request.questions?.[index] ?? ''} Answer: ${answer}`).join(' ')}`);
    }
    if (parts.length === 0) parts.push('The user sent an empty request. Ask what budget in RON they have.');
    return parts.join('\n');
}

export function createChatGptIntakeAdapter(options: ChatGptIntakeAdapterOptions): AiIntakeProvider {
    const fetchFn = options.fetchFn ?? fetch;

    async function checkAvailability(): Promise<{ available: boolean; message?: string }> {
        if (options.model === undefined || options.model.trim() === '') {
            return { available: false, message: 'AI intake is not fully configured: no ChatGPT model is set.' };
        }
        let status: Awaited<ReturnType<ChatGptConnectionManager['getStatus']>>;
        try {
            status = await options.connectionManager.getStatus();
        } catch {
            return { available: false, message: 'The ChatGPT connection could not be read. Use the structured form or check the local setup.' };
        }
        if (!status.connected) {
            return { available: false, message: 'No ChatGPT connection has been authorized. Sign in with ChatGPT first.' };
        }
        if (!status.planUsageEnabled) {
            return { available: false, message: 'The ChatGPT connection did not grant plan usage permission. Reconnect and consent to using your ChatGPT plan.' };
        }
        return { available: true };
    }

    async function runIntake(request: AiIntakeProviderRequest): Promise<AiIntakeProviderResult> {
        const availability = await checkAvailability();
        if (!availability.available) {
            return { kind: 'unavailable', message: availability.message! };
        }
        let accessToken: string;
        try {
            const token = await options.connectionManager.getValidAccessToken();
            accessToken = token.accessToken;
        } catch (error) {
            if (error instanceof ChatGptConnectionError) {
                if (error.code === 'plan_consent_declined') {
                    return { kind: 'unavailable', message: 'Allow plan usage for this ChatGPT connection to use AI intake.' };
                }
                if (error.code === 'reauthorization_required') {
                    return { kind: 'unavailable', message: 'The ChatGPT connection expired or was revoked. Reconnect to use AI intake.' };
                }
                return { kind: 'unavailable', message: 'No ChatGPT connection has been authorized. Sign in with ChatGPT first.' };
            }
            return { kind: 'failure', reason: 'provider_error', message: 'The ChatGPT connection could not be used.' };
        }

        const input: ResponseInputMessage[] = [{ role: 'user', content: buildUserContent(request) }];
        try {
            const result = await runResponsesInference({
                accessToken,
                model: options.model!,
                instructions: INTAKE_INSTRUCTIONS,
                input,
                timeoutMs: options.timeoutMs,
                fetchFn,
            });
            return { kind: 'raw_output', text: result.text };
        } catch (error) {
            if (error instanceof ResponsesInferenceError) {
                const messages = {
                    timeout: 'The ChatGPT inference request timed out.',
                    rate_limited: 'The ChatGPT plan usage limit was reached.',
                    provider_error: 'ChatGPT could not complete this request. Check the connection or use the structured form.',
                };
                return { kind: 'failure', reason: error.kind, message: messages[error.kind] };
            }
            return { kind: 'failure', reason: 'provider_error', message: 'The ChatGPT inference request failed.' };
        }
    }

    return {
        getAvailability: checkAvailability,
        runIntake,
    };
}
