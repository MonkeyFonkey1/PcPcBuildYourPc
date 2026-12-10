// AI intake service (Chapter 9 prompt 2).
//
// Turns a validated free-text request into a safe typed intake outcome by
// delegating to a provider through the `AiIntakeProvider` seam and parsing
// the untrusted model output through the Prompt 1 contract validators
// (`validateProviderIntakeOutcome`). Hard rules here:
//
// - AI stays off until enabled and the provider reports availability; the
//   disabled path never contacts the provider.
// - The provider may only return a ready proposal or a clarification; any
//   other shape is unusable output and becomes `failed` with reason
//   `invalid_provider_output`.
// - Clarification state is kept by the service and identified by a short-lived
//   continuation ID. The model receives only the context for the current turn.
// - Prompt text, model output and credentials are never logged.

import { randomBytes } from 'node:crypto';
import {
    AiConfirmedIntake,
    AiIntakeInputError,
    AiIntakeOutcome,
    AI_INTAKE_LIMITS,
    validateAiIntakeRequest,
    validateProviderIntakeOutcome,
} from '../domain/ai/intakeContract';
import { AiIntakeProvider, AiIntakeProviderRequest } from './aiIntakeProvider';

export interface AiIntakeServiceOptions {
    provider: AiIntakeProvider;
    // Master switch; AI stays off until the owner enables it and completes
    // the ChatGPT connection with plan consent.
    enabled: boolean;
}

export interface AiIntakeService {
    runIntake(input: unknown): Promise<AiIntakeOutcome>;
}

function disabledOutcome(): AiIntakeOutcome {
    return { status: 'unavailable', message: 'AI intake is disabled. Enable it in the backend configuration and connect ChatGPT to use it.' };
}

const CONTINUATION_LIFETIME_MS = 15 * 60_000;
const MAX_PENDING_CONTINUATIONS = 100;

interface ClarificationState {
    message?: string;
    confirmed: AiConfirmedIntake;
    questions: string[];
    turnsUsed: number;
    expiresAt: number;
    inFlight: boolean;
}

export function createAiIntakeService(options: AiIntakeServiceOptions): AiIntakeService {
    const continuations = new Map<string, ClarificationState>();

    async function runIntake(input: unknown): Promise<AiIntakeOutcome> {
        const { continuationId, answers, confirmed, message } = validateAiIntakeRequest(input);
        if (!options.enabled) {
            return disabledOutcome();
        }

        const state = continuationId === undefined ? undefined : continuations.get(continuationId);
        if (continuationId !== undefined && (!state || state.expiresAt <= Date.now() || state.inFlight)) {
            throw new AiIntakeInputError(['This AI intake continuation is unavailable. Restart AI intake or use the structured form.']);
        }
        if (answers?.length && (!state || answers.length > state.questions.length)) {
            throw new AiIntakeInputError(['Clarification answers must match the pending questions']);
        }

        if (state) state.inFlight = true;
        try {
            const outcome = await runProviderTurn({
                message: message ?? state?.message,
                confirmed: { ...state?.confirmed, ...confirmed },
                questions: state?.questions,
                answers,
            }, state?.turnsUsed ?? 0);
            if (continuationId && (outcome.status === 'ready' || outcome.status === 'clarification'
                || (outcome.status === 'failed' && outcome.reason === 'clarification_exhausted'))) {
                continuations.delete(continuationId);
            }
            return outcome;
        } finally {
            if (state) state.inFlight = false;
        }
    }

    async function runProviderTurn(request: AiIntakeProviderRequest, turnsUsed: number): Promise<AiIntakeOutcome> {
        const availability = await options.provider.getAvailability();
        if (!availability.available) {
            return { status: 'unavailable', message: availability.message ?? 'AI intake is not available.' };
        }

        const providerResult = await options.provider.runIntake(request);
        if (providerResult.kind === 'unavailable') {
            return { status: 'unavailable', message: providerResult.message };
        }
        if (providerResult.kind === 'failure') {
            return {
                status: 'failed',
                reason: providerResult.reason,
                message: providerResult.message,
            };
        }

        // Untrusted model output: parse and validate through the Prompt 1
        // contract. Invalid JSON or any contract violation is a typed
        // failure, never a partial success.
        let parsed: unknown;
        try {
            parsed = JSON.parse(providerResult.text);
        } catch {
            return {
                status: 'failed',
                reason: 'invalid_provider_output',
                message: 'The model did not return a valid JSON intake outcome.',
            };
        }
        let outcome: ReturnType<typeof validateProviderIntakeOutcome>;
        try {
            outcome = validateProviderIntakeOutcome(parsed);
        } catch (error) {
            if (error instanceof AiIntakeInputError) {
                return {
                    status: 'failed',
                    reason: 'invalid_provider_output',
                    message: 'The model returned an unusable intake outcome.',
                };
            }
            throw error;
        }

        const confirmed = request.confirmed ?? {};
        if (outcome.status === 'ready') {
            return {
                ...outcome,
                proposal: {
                    ...outcome.proposal,
                    budgetBani: confirmed.budgetConfirmed === true && confirmed.budgetBani !== undefined
                        ? confirmed.budgetBani
                        : outcome.proposal.budgetBani,
                    ...(confirmed.profile !== undefined ? { profile: confirmed.profile } : {}),
                    ...(confirmed.priorities !== undefined ? { priorities: confirmed.priorities } : {}),
                },
            };
        }
        if (turnsUsed >= AI_INTAKE_LIMITS.maxClarificationTurns) {
            return {
                status: 'failed',
                reason: 'clarification_exhausted',
                message: `AI intake stopped after ${AI_INTAKE_LIMITS.maxClarificationTurns} clarification turns. Set the budget and options manually.`,
            };
        }

        const now = Date.now();
        for (const [id, state] of continuations) {
            if (state.expiresAt <= now) continuations.delete(id);
        }
        if (continuations.size >= MAX_PENDING_CONTINUATIONS) {
            const oldest = [...continuations].find(([, state]) => !state.inFlight);
            if (!oldest) return { status: 'unavailable', message: 'AI intake is busy. Please try again.' };
            continuations.delete(oldest[0]);
        }
        const continuationId = randomBytes(32).toString('hex');
        continuations.set(continuationId, {
            message: request.message,
            confirmed,
            questions: outcome.questions,
            turnsUsed: turnsUsed + 1,
            expiresAt: now + CONTINUATION_LIFETIME_MS,
            inFlight: false,
        });
        return { status: 'clarification', questions: outcome.questions, confirmed, continuationId };
    }

    return { runIntake };
}
