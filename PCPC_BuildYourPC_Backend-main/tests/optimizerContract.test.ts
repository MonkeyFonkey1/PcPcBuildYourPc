import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    EligibleOffer,
    OptimizerInput,
    OptimizerInputError,
    validateOptimizerInput,
} from '../src/domain/builds/optimizerContract';

// Focused validation tests for the Stage 2 optimizer contract. Feasibility is
// search outcome and is intentionally not tested here.

function component(id: string, type: string) {
    // `price` is the legacy display field; the optimizer prices parts through
    // offers, so the value here is irrelevant.
    return { _id: id, type, modelName: `Model ${id}`, price: 0, specs: {} };
}

function offer(offerId: string, componentId: string, amountBani = 10000): EligibleOffer {
    return {
        offerId,
        componentId,
        price: { amountBani, currency: 'RON' },
        availability: 'in_stock',
    };
}

function baseInput(overrides: Partial<OptimizerInput> = {}): OptimizerInput {
    return {
        catalogue: [
            component('cpu1', 'CPU'),
            component('mb1', 'Motherboard'),
        ],
        offers: [
            offer('off-cpu', 'cpu1', 200000),
            offer('off-mb', 'mb1', 150000),
        ],
        requirements: { requiredCategories: ['CPU', 'Motherboard'] },
        budgetBani: 1_000_000,
        ...overrides,
    };
}

function issuesOf(input: OptimizerInput): string[] {
    try {
        validateOptimizerInput(input);
    } catch (error) {
        assert.ok(error instanceof OptimizerInputError);
        return error.issues;
    }
    return [];
}

describe('optimizer contract validation', () => {
    it('accepts a well-formed input', () => {
        assert.doesNotThrow(() => validateOptimizerInput(baseInput()));
        assert.deepEqual(issuesOf(baseInput()), []);
    });

    it('rejects a non-positive or non-integer budget', () => {
        for (const budgetBani of [0, -1, 100.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
            const issues = issuesOf(baseInput({ budgetBani }));
            assert.ok(
                issues.some(issue => issue.includes('budgetBani')),
                `expected a budget issue for ${budgetBani}`,
            );
        }
    });

    it('rejects offers with non-RON, non-integer or non-positive prices', () => {
        const badOffers: EligibleOffer[] = [
            { offerId: 'a', componentId: 'cpu1', price: { amountBani: 10000, currency: 'EUR' as 'RON' }, availability: 'in_stock' },
            { offerId: 'b', componentId: 'cpu1', price: { amountBani: 10.5, currency: 'RON' }, availability: 'in_stock' },
            { offerId: 'c', componentId: 'cpu1', price: { amountBani: 0, currency: 'RON' }, availability: 'in_stock' },
        ];
        const issues = issuesOf(baseInput({ offers: badOffers }));
        assert.equal(issues.length, 3);
        assert.ok(issues[0].includes('positive integer RON amountBani'));
    });

    it('rejects out-of-stock offers: the optimizer receives only usable offers', () => {
        const issues = issuesOf(baseInput({
            offers: [offer('a', 'cpu1'), { ...offer('b', 'mb1'), availability: 'out_of_stock' as 'in_stock' }],
        }));
        assert.ok(issues.some(issue => issue.includes('in_stock')));
    });

    it('rejects offers that reference components outside the catalogue or repeat ids', () => {
        const issues = issuesOf(baseInput({
            offers: [offer('off-x', 'ghost'), offer('off-cpu', 'cpu1'), offer('off-cpu', 'mb1')],
        }));
        assert.ok(issues.some(issue => issue.includes("unknown component 'ghost'")));
        assert.ok(issues.some(issue => issue.includes("repeats offer id 'off-cpu'")));
    });

    it('rejects non-canonical and repeated required categories', () => {
        const issues = issuesOf(baseInput({
            requirements: { requiredCategories: ['Gaming PC', 'PC Case', 'constructor', 'CPU', 'CPU'] as never },
        }));
        assert.ok(issues.some(issue => issue.includes("not a canonical category: 'Gaming PC'")));
        assert.ok(issues.some(issue => issue.includes("not a canonical category: 'PC Case'")));
        assert.ok(issues.some(issue => issue.includes("not a canonical category: 'constructor'")));
        assert.ok(issues.some(issue => issue.includes("repeats 'CPU'")));
    });

    it('rejects empty requirements', () => {
        assert.match(issuesOf(baseInput({ requirements: { requiredCategories: [] } })).join(' '), /non-empty array/);
    });

    it('rejects missing and padded IDs consistently across inputs', () => {
        const issues = issuesOf(baseInput({
            catalogue: [component(' cpu1 ', 'CPU'), component('', 'Motherboard')],
            offers: [offer(' off-cpu ', ' cpu1 ')],
            requirements: { requiredCategories: ['CPU'], lockedComponentIds: [' cpu1 '] },
        }));
        assert.equal(issues.filter(issue => issue.includes('without surrounding whitespace')).length, 5);
    });

    it('rejects two distinct locks in the same category', () => {
        const issues = issuesOf(baseInput({
            catalogue: [...baseInput().catalogue, component('cpu2', 'CPU')],
            requirements: { requiredCategories: ['CPU', 'Motherboard'], lockedComponentIds: ['cpu1', 'cpu2'] },
        }));
        assert.match(issues.join(' '), /locks a second 'CPU' component/);
    });

    it('rejects locked parts that are unknown, duplicated or in a non-required category', () => {
        const issues = issuesOf(baseInput({
            requirements: {
                requiredCategories: ['CPU'],
                lockedComponentIds: ['ghost', 'cpu1', 'cpu1', 'mb1'],
            },
        }));
        assert.ok(issues.some(issue => issue.includes('ghost') && issue.includes('not in the catalogue')));
        assert.ok(issues.some(issue => issue.includes("repeats component 'cpu1'")));
        assert.ok(issues.some(issue => issue.includes("'Motherboard' component but that category is not required")));
    });

    it('accepts locked parts whose category is required', () => {
        assert.doesNotThrow(() => validateOptimizerInput(baseInput({
            requirements: {
                requiredCategories: ['CPU', 'Motherboard'],
                lockedComponentIds: ['cpu1'],
            },
        })));
    });

    it('treats an empty catalogue and impossible budget as valid input, not invalid', () => {
        // Feasibility is the search's job; validation only checks structure.
        assert.doesNotThrow(() => validateOptimizerInput(baseInput({ catalogue: [], offers: [] })));
        assert.doesNotThrow(() => validateOptimizerInput(baseInput({ budgetBani: 1 })));
    });

    it('rejects malformed limits but allows limits to be omitted', () => {
        assert.doesNotThrow(() => validateOptimizerInput(baseInput({ limits: undefined })));
        const issues = issuesOf(baseInput({ limits: { maxCandidates: 0, maxExploredNodes: -5 } }));
        assert.ok(issues.some(issue => issue.includes('limits.maxCandidates')));
        assert.ok(issues.some(issue => issue.includes('limits.maxExploredNodes')));
    });
});
