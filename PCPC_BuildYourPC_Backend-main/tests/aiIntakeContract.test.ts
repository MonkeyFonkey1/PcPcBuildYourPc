import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    AI_INTAKE_LIMITS,
    AiIntakeInputError,
    AiIntakeRequest,
    AiRequirementsProposal,
    validateAiIntakeRequest,
    validateConfirmedIntake,
    validateProviderIntakeOutcome,
    validateRequirementsProposal,
} from '../src/domain/ai/intakeContract';

// Chapter 9 prompt 1: the intake contract and its validators. Pure domain —
// no provider, no routes, no I/O. The validators are the boundary every
// producer (UI requests now, provider output in the next prompt) must pass.

function issuesOf(fn: () => unknown): string[] {
    try {
        fn();
    } catch (error) {
        assert.ok(error instanceof AiIntakeInputError, `expected AiIntakeInputError, got ${String(error)}`);
        return error.issues;
    }
    throw new Error('expected the validator to reject this input');
}

describe('ai intake request validation', () => {
    it('accepts a bounded free-text request with confirmed fields', () => {
        const request: AiIntakeRequest = validateAiIntakeRequest({
            message: 'I need a PC for gaming around 16000 RON',
            confirmed: {
                budgetBani: 1_600_000,
                budgetConfirmed: true,
                profile: 'gaming',
                priorities: ['performance', 'price'],
            },
        });
        assert.equal(request.message, 'I need a PC for gaming around 16000 RON');
        assert.equal(request.confirmed!.budgetBani, 1_600_000);
        assert.equal(request.confirmed!.priorities![0], 'performance');
    });

    it('accepts clarification answers within the bounds', () => {
        const request = validateAiIntakeRequest({
            message: 'More details',
            answers: ['Mostly single-player at 1440p', 'I want room for a second SSD'],
        });
        assert.equal(request.answers!.length, 2);
    });

    it('rejects unexpected fields on the request', () => {
        const issues = issuesOf(() => validateAiIntakeRequest({
            message: 'hello',
            sessionId: 'sneaky',
        }));
        assert.ok(issues.some(issue => issue.includes("unexpected field 'sessionId'")));
    });

    it('rejects oversized and empty text', () => {
        const longMessage = 'x'.repeat(AI_INTAKE_LIMITS.messageMaxLength + 1);
        assert.ok(issuesOf(() => validateAiIntakeRequest({ message: longMessage }))[0]
            .includes('at most 1000 characters'));
        assert.ok(issuesOf(() => validateAiIntakeRequest({ message: '   ' }))[0]
            .includes('non-empty'));
        const longAnswer = 'x'.repeat(AI_INTAKE_LIMITS.answerMaxLength + 1);
        const answerIssues = issuesOf(() => validateAiIntakeRequest({ answers: [longAnswer] }));
        assert.ok(answerIssues.some(issue => issue.includes('answers[0]')));
        const tooMany = Array.from({ length: AI_INTAKE_LIMITS.maxAnswers + 1 }, () => 'ok');
        assert.ok(issuesOf(() => validateAiIntakeRequest({ answers: tooMany }))[0]
            .includes(`at most ${AI_INTAKE_LIMITS.maxAnswers} replies`));
    });

    it('rejects invalid confirmed fields, including model-invented control fields', () => {
        const issues = issuesOf(() => validateAiIntakeRequest({
            confirmed: {
                budgetBani: -1,
                profile: 'mining',
                priorities: ['prestige'],
                lockedComponentIds: ['6b1171167c8b3f607c9cd66c'],
                maxExploredNodes: 1,
            },
        }));
        assert.ok(issues.some(issue => issue.includes('budgetBani must be a positive integer')));
        assert.ok(issues.some(issue => issue.includes('supported profiles: gaming, workstation, office, home-theater')));
        assert.ok(issues.some(issue => issue.includes("unexpected field 'lockedComponentIds'")));
        assert.ok(issues.some(issue => issue.includes("unexpected field 'maxExploredNodes'")));
        assert.ok(issuesOf(() => validateConfirmedIntake({ clarificationTurnsUsed: 99 }))[0]
            .includes("unexpected field 'clarificationTurnsUsed'"));
        assert.match(issuesOf(() => validateConfirmedIntake({ budgetConfirmed: true }))[0], /requires budgetBani/);
    });
});

describe('ai requirements proposal validation', () => {
    it('accepts valid RON bani budgets and supported vocabulary', () => {
        for (const budgetBani of [1, 1_614_991, Number.MAX_SAFE_INTEGER]) {
            const proposal: AiRequirementsProposal = validateRequirementsProposal({ budgetBani });
            assert.equal(proposal.budgetBani, budgetBani);
        }
        const full = validateRequirementsProposal({
            budgetBani: 1_600_000,
            profile: 'home-theater',
            priorities: ['quietness', 'price'],
        });
        assert.equal(full.profile, 'home-theater');
        assert.deepEqual(full.priorities, ['quietness', 'price']);
    });

    it('rejects missing, ambiguous and non-integer budgets', () => {
        assert.ok(issuesOf(() => validateRequirementsProposal({}))[0].includes('budgetBani is required'));
        for (const budgetBani of [0, -5, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '1600000']) {
            const issues = issuesOf(() => validateRequirementsProposal({ budgetBani }));
            assert.ok(issues[0].includes('positive integer number of bani'), `budget ${String(budgetBani)}`);
        }
    });

    it('rejects unsupported values and duplicate priorities', () => {
        const issues = issuesOf(() => validateRequirementsProposal({
            budgetBani: 1_000_000,
            profile: 'server',
            priorities: ['price', 'price'],
        }));
        assert.ok(issues.some(issue => issue.includes("profile 'server' is not supported")));
        assert.ok(issues.some(issue => issue.includes("repeats 'price'")));
    });

    it('keeps ids, locks, prices, quotes and solver controls out of proposals', () => {
        const issues = issuesOf(() => validateRequirementsProposal({
            budgetBani: 1_000_000,
            sessionId: 'abc',
            lockedComponentIds: ['6b1171167c8b3f607c9cd66c'],
            priceBani: 100,
            quote: 'x.y',
            maxCandidates: 5,
            currency: 'EUR',
        }));
        for (const field of ['sessionId', 'lockedComponentIds', 'priceBani', 'quote', 'maxCandidates', 'currency']) {
            assert.ok(issues.some(issue => issue.includes(`unexpected field '${field}'`)), field);
        }
    });
});

describe('provider outcome validation', () => {
    it('accepts a ready proposal and always requires budget confirmation', () => {
        const outcome = validateProviderIntakeOutcome({
            status: 'ready',
            requirements: {
                budgetBani: 1_600_000,
                profile: 'gaming',
                priorities: ['performance', 'price'],
            },
        });
        assert.equal(outcome.status, 'ready');
        assert.equal(outcome.status === 'ready' && outcome.requiresBudgetConfirmation, true);
    });

    it('treats a ready outcome without a usable budget as unusable output', () => {
        for (const requirements of [undefined, {}, { budgetBani: 0 }, { budgetBani: 1600, currency: 'EUR' }]) {
            const issues = issuesOf(() => validateProviderIntakeOutcome({
                status: 'ready',
                ...(requirements !== undefined ? { requirements } : {}),
            }));
            assert.ok(issues.length > 0);
        }
    });

    it('accepts bounded questions and rejects provider-authored confirmed fields', () => {
        const outcome = validateProviderIntakeOutcome({
            status: 'clarification',
            questions: ['Is the 16000 RON budget for parts only?', 'Do you need peripherals included?'],
        });
        assert.equal(outcome.status, 'clarification');
        if (outcome.status !== 'clarification') return;
        assert.equal(outcome.questions.length, 2);
        assert.match(issuesOf(() => validateProviderIntakeOutcome({
            status: 'clarification', questions: ['Budget?'], confirmed: { profile: 'gaming' },
        }))[0], /unexpected field 'confirmed'/);
    });

    it('rejects missing, excessive or oversized questions', () => {
        assert.ok(issuesOf(() => validateProviderIntakeOutcome({
            status: 'clarification', questions: [],
        })).length > 0);
        const tooMany = Array.from({ length: AI_INTAKE_LIMITS.maxQuestions + 1 }, () => 'q?');
        assert.ok(issuesOf(() => validateProviderIntakeOutcome({
            status: 'clarification', questions: tooMany,
        }))[0].includes('1 to 3 questions'));
        const longQuestion = 'x'.repeat(AI_INTAKE_LIMITS.questionMaxLength + 1);
        assert.ok(issuesOf(() => validateProviderIntakeOutcome({
            status: 'clarification', questions: [longQuestion],
        }))[0].includes('questions[0]'));
    });

    it('rejects provider outcomes that claim error, unavailable or unknown statuses', () => {
        for (const status of ['failed', 'unavailable', 'PROPOSAL', undefined]) {
            const issues = issuesOf(() => validateProviderIntakeOutcome(
                status === undefined ? {} : { status },
            ));
            assert.ok(issues[0].includes('is not a provider outcome'), String(status));
        }
    });

    it('rejects unexpected fields on provider outcomes', () => {
        const issues = issuesOf(() => validateProviderIntakeOutcome({
            status: 'ready',
            requirements: { budgetBani: 1_000_000 },
            sessionId: 'sneaky',
        }));
        assert.ok(issues.some(issue => issue.includes("unexpected field 'sessionId'")));
    });
});
