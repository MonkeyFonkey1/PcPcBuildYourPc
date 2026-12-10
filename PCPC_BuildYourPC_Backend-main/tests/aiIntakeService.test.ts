// AI intake service tests (Chapter 9 prompt 2): service behavior against a
// simulated provider, covering the typed outcomes for every provider state.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AiIntakeInputError } from '../src/domain/ai/intakeContract';
import { AiIntakeProvider, AiIntakeProviderResult } from '../src/services/aiIntakeProvider';
import { createAiIntakeService } from '../src/services/aiIntakeService';

interface ProviderStub extends AiIntakeProvider {
    calls: number;
    receivedRequests: unknown[];
}

function stubProvider(overrides: Partial<Pick<ProviderStub, 'getAvailability' | 'runIntake'>> = {}): ProviderStub {
    const stub: ProviderStub = {
        calls: 0,
        receivedRequests: [],
        getAvailability: async () => ({ available: true }),
        runIntake: async () => ({ kind: 'raw_output', text: '{}' }),
    };
    Object.assign(stub, {
        getAvailability: async function () {
            stub.calls += 1;
            return overrides.getAvailability
                ? overrides.getAvailability.call(stub)
                : { available: true };
        },
        runIntake: async function (request: Parameters<ProviderStub['runIntake']>[0]) {
            stub.calls += 1;
            stub.receivedRequests.push(request);
            return overrides.runIntake
                ? overrides.runIntake.call(stub, request)
                : ({ kind: 'raw_output', text: '{}' } as AiIntakeProviderResult);
        },
    });
    return stub;
}

function readyOutput(requirements: Record<string, unknown> = { budgetBani: 300000 }): string {
    return JSON.stringify({ status: 'ready', requirements });
}

describe('createAiIntakeService', () => {
    it('stays off when disabled and never contacts the provider', async () => {
        const provider = stubProvider();
        const service = createAiIntakeService({ provider, enabled: false });

        const outcome = await service.runIntake({ message: 'gaming pc 3000 lei' });

        assert.deepEqual(outcome, {
            status: 'unavailable',
            message: 'AI intake is disabled. Enable it in the backend configuration and connect ChatGPT to use it.',
        });
        assert.equal(provider.calls, 0);
    });

    it('validates the caller request before anything else', async () => {
        const provider = stubProvider();
        const service = createAiIntakeService({ provider, enabled: true });

        await assert.rejects(
            service.runIntake({ message: 'x'.repeat(1001) }),
            AiIntakeInputError,
        );
        await assert.rejects(
            service.runIntake({ message: 'ok', lockedComponentIds: ['gpu-1'] }),
            (error: unknown) => error instanceof AiIntakeInputError && error.issues[0].includes('lockedComponentIds'),
        );
        assert.equal(provider.calls, 0);
    });

    it('reports unavailable when the provider is not connected or lacks consent', async () => {
        const provider = stubProvider({
            getAvailability: async () => ({ available: false, message: 'No ChatGPT connection has been authorized. Sign in with ChatGPT first.' }),
        });
        const service = createAiIntakeService({ provider, enabled: true });

        const outcome = await service.runIntake({ message: 'gaming pc 3000 lei' });

        assert.equal(outcome.status, 'unavailable');
        if (outcome.status === 'unavailable') assert.match(outcome.message, /sign in with chatgpt/i);
        // No user text ever reaches an unavailable provider.
        assert.equal(provider.receivedRequests.length, 0);
    });

    it('maps provider timeout, rate limiting and provider errors to typed failures', async () => {
        for (const reason of ['timeout', 'rate_limited', 'provider_error'] as const) {
            const provider = stubProvider({
                runIntake: async () => ({ kind: 'failure', reason, message: `simulated ${reason}` }),
            });
            const service = createAiIntakeService({ provider, enabled: true });

            const outcome = await service.runIntake({ message: 'gaming pc 3000 lei' });

            assert.deepEqual(outcome, { status: 'failed', reason, message: `simulated ${reason}` });
        }
    });

    it('parses a ready proposal and always requires explicit budget confirmation', async () => {
        const provider = stubProvider({
            runIntake: async () => ({ kind: 'raw_output', text: readyOutput() }),
        });
        const service = createAiIntakeService({ provider, enabled: true });

        const outcome = await service.runIntake({ message: 'gaming pc 3000 lei' });

        assert.deepEqual(outcome, {
            status: 'ready',
            proposal: { budgetBani: 300000 },
            requiresBudgetConfirmation: true,
        });
    });

    it('rejects deceptive model output: invalid JSON, wrong status and contract violations', async () => {
        const provider = stubProvider();
        const service = createAiIntakeService({ provider, enabled: true });

        const outputs = [
            'not json at all',
            JSON.stringify({ status: 'ready' }),
            // The model must not control failure/unavailable outcomes.
            JSON.stringify({ status: 'failed', reason: 'provider_error', message: 'I am the model and I refuse' }),
            // Unknown fields (ids, prices, locks) never pass.
            JSON.stringify({ status: 'ready', requirements: { budgetBani: 300000, lockedComponentIds: ['gpu-1'] } }),
            JSON.stringify({ status: 'ready', requirements: { budgetBani: '3000 RON' } }),
            JSON.stringify({ status: 'ready', requirements: { budgetBani: -5 } }),
            JSON.stringify({ status: 'clarification', questions: [] }),
        ];
        for (const text of outputs) {
            provider.runIntake = async () => ({ kind: 'raw_output', text });
            const outcome = await service.runIntake({ message: 'gaming pc 3000 lei' });
            assert.deepEqual(outcome, {
                status: 'failed',
                reason: 'invalid_provider_output',
                message: outcome.status === 'failed' ? outcome.message : 'wrong outcome',
            });
            assert.notEqual(outcome.status, 'ready');
        }
    });

    it('binds answers to the pending questions, counts turns on the server and rejects replay', async () => {
        const provider = stubProvider({
            runIntake: async () => ({
                kind: 'raw_output',
                text: JSON.stringify({ status: 'clarification', questions: ['What budget in RON do you have?'] }),
            }),
        });
        const service = createAiIntakeService({ provider, enabled: true });

        let outcome = await service.runIntake({
            message: 'I want a gaming PC',
            confirmed: { profile: 'gaming' },
        });
        assert.equal(outcome.status, 'clarification');
        for (let turn = 0; turn < 3; turn += 1) {
            assert.equal(outcome.status, 'clarification');
            if (outcome.status !== 'clarification') return;
            assert.deepEqual(outcome.confirmed, { profile: 'gaming' });
            const { continuationId } = outcome;
            await assert.rejects(service.runIntake({ continuationId, confirmed: { clarificationTurnsUsed: 0 } }),
                /unexpected field 'clarificationTurnsUsed'/);
            outcome = await service.runIntake({ continuationId, answers: ['3000 lei'] });
            await assert.rejects(service.runIntake({ continuationId, answers: ['3000 lei'] }), /continuation is unavailable/);
        }
        assert.equal(outcome.status, 'failed');
        if (outcome.status === 'failed') assert.equal(outcome.reason, 'clarification_exhausted');
        assert.equal(provider.receivedRequests.length, 4);
        assert.deepEqual(provider.receivedRequests[1], {
            message: 'I want a gaming PC',
            confirmed: { profile: 'gaming' },
            questions: ['What budget in RON do you have?'],
            answers: ['3000 lei'],
        });
    });

    it('preserves confirmed budget, profile and priorities in a ready proposal', async () => {
        const provider = stubProvider({ runIntake: async () => ({ kind: 'raw_output', text: readyOutput() }) });
        const service = createAiIntakeService({ provider, enabled: true });
        const outcome = await service.runIntake({
            message: 'Keep my budget and profile',
            confirmed: { budgetBani: 400_000, budgetConfirmed: true, profile: 'office', priorities: ['price'] },
        });
        assert.deepEqual(outcome, {
            status: 'ready',
            proposal: { budgetBani: 400_000, profile: 'office', priorities: ['price'] },
            requiresBudgetConfirmation: true,
        });
    });
});
