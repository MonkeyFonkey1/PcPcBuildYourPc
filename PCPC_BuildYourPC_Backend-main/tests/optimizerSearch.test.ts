import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkBuild } from '../src/domain/compatibility/engine';
import { ComponentRecord } from '../src/domain/compatibility/componentRecord';
import { EligibleOffer, OptimizerInput } from '../src/domain/builds/optimizerContract';
import { DEFAULT_MAX_EXPLORED_NODES, findCandidates } from '../src/domain/builds/optimizer';

// Stage 2 search tests. The tiny catalogue exercises only the CPU/Motherboard
// and RAM rule families, so expectations stay explainable. The brute-force
// comparison is independent of the search: it enumerates every combination,
// applies the budget and the same engine-based D14 acceptance, and must find
// exactly the builds the pruned search returns.

interface TinySpecs {
    socket?: string;
    memoryType?: string;
    memoryModuleFormat?: string;
    memorySlots?: number;
    maxMemoryGb?: number;
    capacityGb?: number;
    moduleCount?: number;
    moduleFormat?: string;
    tdpWatts?: number;
}

function component(id: string, type: string, specs: TinySpecs): ComponentRecord {
    return {
        _id: id,
        type,
        modelName: `Model ${id}`,
        price: 0,
        specs,
    };
}

function offer(offerId: string, componentId: string, amountBani: number): EligibleOffer {
    return {
        offerId,
        componentId,
        price: { amountBani, currency: 'RON' },
        availability: 'in_stock',
    };
}

// Catalogue (id, category, specs, cheapest offer price in bani):
// - cpuA  CPU  AM5/65W            10 000
// - cpuB  CPU  AM5/65W            20 000
// - cpuC  CPU  AM4/65W             5 000  (compatible only with mbB)
// - cpuD  CPU  no socket           1 000  (blocking unknown with any board)
// - mbA   MB   AM5/DDR5/4/256     30 000
// - mbB   MB   AM4/DDR5/2/64      15 000
// - ramA  RAM  DDR5/16GB/2         8 000
// - ramB  RAM  DDR5/16GB/2        12 000
const CATALOGUE: ComponentRecord[] = [
    component('cpuA', 'CPU', { socket: 'AM5', tdpWatts: 65 }),
    component('cpuB', 'CPU', { socket: 'AM5', tdpWatts: 65 }),
    component('cpuC', 'CPU', { socket: 'AM4', tdpWatts: 65 }),
    component('cpuD', 'CPU', { tdpWatts: 65 }),
    component('mbA', 'Motherboard', { socket: 'AM5', memoryType: 'DDR5', memoryModuleFormat: 'DIMM', memorySlots: 4, maxMemoryGb: 256 }),
    component('mbB', 'Motherboard', { socket: 'AM4', memoryType: 'DDR5', memoryModuleFormat: 'DIMM', memorySlots: 2, maxMemoryGb: 64 }),
    component('ramA', 'RAM', { memoryType: 'DDR5', moduleFormat: 'DIMM', capacityGb: 16, moduleCount: 2 }),
    component('ramB', 'RAM', { memoryType: 'DDR5', moduleFormat: 'DIMM', capacityGb: 16, moduleCount: 2 }),
];

const OFFERS: EligibleOffer[] = [
    offer('off-cpuA', 'cpuA', 10_000),
    offer('off-cpuB', 'cpuB', 20_000),
    offer('off-cpuC', 'cpuC', 5_000),
    offer('off-cpuD', 'cpuD', 1_000),
    offer('off-mbA', 'mbA', 30_000),
    offer('off-mbB', 'mbB', 15_000),
    offer('off-ramA', 'ramA', 8_000),
    offer('off-ramB', 'ramB', 12_000),
];

function input(overrides: Partial<OptimizerInput> = {}): OptimizerInput {
    return {
        catalogue: CATALOGUE,
        offers: OFFERS,
        requirements: { requiredCategories: ['CPU', 'Motherboard', 'RAM'] },
        budgetBani: 1_000_000,
        ...overrides,
    };
}

// Brute force over one component per required category (each priced with its
// cheapest offer), filtered by budget and the same D14 acceptance the search
// applies to complete candidates.
function bruteForceKeys(input: OptimizerInput): { keys: string[]; totals: Map<string, number> } {
    const offersByComponent = new Map(OFFERS.map(entry => [entry.componentId, entry]));
    const perCategory = input.requirements.requiredCategories.map(category =>
        CATALOGUE.filter(entry => entry.type === category && offersByComponent.has(entry._id as string))
            .map(entry => entry._id as string),
    );

    const keys: string[] = [];
    const totals = new Map<string, number>();
    function walk(index: number, picked: string[], total: number): void {
        if (index === perCategory.length) {
            if (total > input.budgetBani) return;
            const records = picked.map(id => CATALOGUE.find(entry => entry._id === id)!);
            const { results } = checkBuild(records);
            const blocked = results.some(result =>
                result.status === 'incompatible'
                || (result.status === 'unknown' && result.blocking)
            );
            if (blocked) return;
            const key = [...picked].sort().join('|');
            keys.push(key);
            totals.set(key, total);
            return;
        }
        for (const id of perCategory[index]) {
            walk(index + 1, [...picked, id], total + offersByComponent.get(id)!.price.amountBani);
        }
    }
    walk(0, [], 0);
    return { keys: keys.sort(), totals };
}

// Comparisons against brute force need the full feasible set, so they widen
// the default small-list cap explicitly.
const UNLIMITED = { maxCandidates: 1_000 };

function searchKeys(input: OptimizerInput): string[] {
    const result = findCandidates({ ...input, limits: { ...UNLIMITED, ...input.limits } });
    if (result.status !== 'success') return [];
    return result.candidates
        .map(candidate => candidate.components.map(part => part.componentId).sort().join('|'))
        .sort();
}

// Deterministic seeded shuffle (mulberry32): reorders catalogue and offers
// without changing the multiset of parts.
function shuffle<T>(items: T[], seed: number): T[] {
    let state = seed >>> 0;
    const next = () => {
        state = (state + 0x6D2B79F5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = Math.floor(next() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

describe('optimizer search', () => {
    it('finds the exhaustive set of feasible builds on the tiny catalogue (pruning discards nothing)', () => {
        for (const budgetBani of [1_000, 20_000, 28_000, 30_000, 48_000, 100_000]) {
            const testInput = input({ budgetBani });
            const brute = bruteForceKeys(testInput);
            const searched = searchKeys(testInput);
            assert.deepEqual(searched, brute.keys, `budget ${budgetBani}`);
        }
    });

    it('returns an exact-budget build with the total taken from offer prices', () => {
        // cpuC + mbB + ramA = 5 000 + 15 000 + 8 000 = 28 000 bani exactly.
        const result = findCandidates(input({ budgetBani: 28_000 }));
        assert.equal(result.status, 'success');
        if (result.status !== 'success') return;
        const best = result.candidates[0];
        assert.deepEqual(
            best.components.map(part => part.componentId).sort(),
            ['cpuC', 'mbB', 'ramA'],
        );
        assert.equal(best.totalBani, 28_000);
        assert.equal(
            best.components.reduce((sum, part) => sum + part.priceBani, 0),
            best.totalBani,
        );
        assert.ok(best.components.every(part => part.offerId && part.priceBani > 0));
        assert.match(best.rankingReasons[0], /lowest parts total/i);
    });

    it('finds nothing when the budget is one ban under the cheapest feasible build', () => {
        const result = findCandidates(input({ budgetBani: 27_999 }));
        assert.deepEqual(result, { status: 'no-feasible-build' });
    });

    it('reports no-feasible-build when a required category has no eligible offer', () => {
        const withoutRamOffers = input({
            offers: OFFERS.filter(entry => !entry.componentId.startsWith('ram')),
            budgetBani: 1_000_000,
        });
        assert.deepEqual(findCandidates(withoutRamOffers), { status: 'no-feasible-build' });
    });

    it('rejects ineligible (out-of-stock) offers at the input boundary', () => {
        const staleOffer: EligibleOffer = { ...OFFERS[6], availability: 'out_of_stock' as 'in_stock' };
        assert.throws(
            () => findCandidates(input({ offers: [...OFFERS.slice(0, 6), staleOffer, OFFERS[7]] })),
            /in_stock/,
        );
    });

    it('skips incompatible combinations instead of failing the search', () => {
        // CPU + Motherboard only: cpuC+mbB (AM4) is the sole feasible pair
        // within 30 000 bani; every AM5 cpu + mbB and AM4 cpu + mbA pairing
        // is socket-incompatible.
        const result = findCandidates(input({
            requirements: { requiredCategories: ['CPU', 'Motherboard'] },
            budgetBani: 30_000,
        }));
        assert.equal(result.status, 'success');
        if (result.status !== 'success') return;
        assert.deepEqual(
            result.candidates.map(candidate => candidate.components.map(part => part.componentId).sort().join('|')),
            ['cpuC|mbB'],
        );
    });

    it('rejects blocking unknowns under D14 and still returns the feasible remainder', () => {
        // cpuD has no socket: every build containing it is a blocking unknown
        // and must be rejected, while cpuC+mbB stays feasible.
        const result = findCandidates(input({
            requirements: { requiredCategories: ['CPU', 'Motherboard'] },
            budgetBani: 30_000,
        }));
        assert.equal(result.status, 'success');
        if (result.status !== 'success') return;
        assert.ok(result.candidates.every(candidate =>
            !candidate.components.some(part => part.componentId === 'cpuD'),
        ));
    });

    it('reports no-feasible-build when only blocking-unknown components are affordable', () => {
        // With 16 000 bani the only affordable CPU+Motherboard pair is
        // cpuD+mbB (1 000 + 15 000); cpuD has no socket, so the engine
        // reports a blocking unknown and the search is infeasible — not
        // invalid input, not a limit stop.
        const result = findCandidates(input({
            requirements: { requiredCategories: ['CPU', 'Motherboard'] },
            budgetBani: 16_000,
        }));
        assert.deepEqual(result, { status: 'no-feasible-build' });
    });

    it('stops at the node limit and marks the result limit-reached', () => {
        const unbounded = findCandidates(input({ budgetBani: 100_000 }));
        assert.equal(unbounded.status, 'success');
        const limited = findCandidates(input({ budgetBani: 100_000, limits: { maxExploredNodes: 2 } }));
        assert.equal(limited.status, 'limit-reached');
        if (limited.status !== 'limit-reached' || unbounded.status !== 'success') return;
        const allKeys = new Set(unbounded.candidates.map(candidate =>
            candidate.components.map(part => part.componentId).sort().join('|')));
        assert.ok(limited.candidates.every(candidate =>
            allKeys.has(candidate.components.map(part => part.componentId).sort().join('|'))));
    });

    it('succeeds when the node limit covers the whole search', () => {
        const result = findCandidates(input({
            budgetBani: 100_000,
            limits: { maxExploredNodes: 1_000_000 },
        }));
        assert.equal(result.status, 'success');
        assert.deepEqual(searchKeys(input({ budgetBani: 100_000 })), bruteForceKeys(input({ budgetBani: 100_000 })).keys);
    });

    it('honours locked components and prices them from their offers', () => {
        const result = findCandidates(input({
            requirements: {
                requiredCategories: ['CPU', 'Motherboard'],
                lockedComponentIds: ['cpuC'],
            },
            budgetBani: 1_000_000,
        }));
        assert.equal(result.status, 'success');
        if (result.status !== 'success') return;
        assert.ok(result.candidates.length > 0);
        assert.ok(result.candidates.every(candidate =>
            candidate.components.some(part => part.componentId === 'cpuC')));
        const brute = bruteForceKeys(input({
            requirements: { requiredCategories: ['CPU', 'Motherboard'] },
            budgetBani: 1_000_000,
        }));
        const bruteLocked = brute.keys.filter(key => key.includes('cpuC'));
        assert.deepEqual(searchKeys(input({
            requirements: { requiredCategories: ['CPU', 'Motherboard'], lockedComponentIds: ['cpuC'] },
            budgetBani: 1_000_000,
        })), bruteLocked);
    });

    it('returns the same ordered candidates when input parts and offers are shuffled', () => {
        for (const seed of [1, 7, 42, 1234, 99991]) {
            const baseline = findCandidates({
                ...input({ budgetBani: 100_000 }),
                limits: UNLIMITED,
            });
            const shuffled = findCandidates({
                catalogue: shuffle(CATALOGUE, seed),
                offers: shuffle(OFFERS, seed + 1),
                requirements: { requiredCategories: ['CPU', 'Motherboard', 'RAM'] },
                budgetBani: 100_000,
                limits: UNLIMITED,
            });
            assert.equal(shuffled.status, 'success');
            assert.deepEqual(shuffled, baseline, `seed ${seed}`);
        }
    });

    it('caps the ranked list at a small default when maxCandidates is omitted', () => {
        // Budget 100 000 has six feasible builds (see the brute-force set);
        // the default result must still carry only a small ranked prefix.
        const brute = bruteForceKeys(input({ budgetBani: 100_000 }));
        assert.ok(brute.keys.length > 5, 'precondition: more than five feasible builds');
        const result = findCandidates(input({ budgetBani: 100_000 }));
        assert.equal(result.status, 'success');
        if (result.status !== 'success') return;
        assert.ok(result.candidates.length <= 5);
        const unlimited = findCandidates({ ...input({ budgetBani: 100_000 }), limits: UNLIMITED });
        assert.equal(unlimited.status, 'success');
        if (unlimited.status !== 'success') return;
        assert.ok(unlimited.candidates.length > 5);
        assert.deepEqual(result.candidates, unlimited.candidates.slice(0, 5));
    });

    it('uses a default node limit and returns the ranked prefix explored so far', () => {
        const size = Math.ceil(Math.sqrt(DEFAULT_MAX_EXPLORED_NODES)) + 1;
        const catalogue = Array.from({ length: size }, (_, index) => [
            component(`cpu-${index}`, 'CPU', {}),
            component(`fan-${index}`, 'Case Fan', {}),
        ]).flat();
        const testInput = input({
            catalogue,
            offers: catalogue.map(entry => offer(`offer-${entry._id}`, String(entry._id), 100)),
            requirements: { requiredCategories: ['CPU', 'Case Fan'] },
        });
        const limited = findCandidates(testInput);
        assert.equal(limited.status, 'limit-reached');
        if (limited.status !== 'limit-reached') return;
        assert.equal(limited.candidates.length, 5);
        const exhausted = findCandidates({ ...testInput, limits: { maxExploredNodes: size * (size + 1) } });
        assert.equal(exhausted.status, 'success');
        if (exhausted.status !== 'success') return;
        assert.deepEqual(limited.candidates.map(entry => entry.components), exhausted.candidates.map(entry => entry.components));
    });

    it('orders distinct IDs that compare equal under locale collation', () => {
        const catalogue = [component('é', 'CPU', {}), component('e\u0301', 'CPU', {})];
        const offers = catalogue.map(entry => offer(`offer-${entry._id}`, String(entry._id), 100));
        const testInput = input({ catalogue, offers, requirements: { requiredCategories: ['CPU'] }, limits: { maxCandidates: 1 } });
        const baseline = findCandidates(testInput);
        assert.equal(baseline.status, 'success');
        if (baseline.status !== 'success') return;
        assert.equal(baseline.candidates[0].components[0].componentId, 'e\u0301');
        assert.deepEqual(findCandidates({ ...testInput, catalogue: [...catalogue].reverse(), offers: [...offers].reverse() }), baseline);
    });

    it('maps legacy catalogue categories to canonical requirements', () => {
        const result = findCandidates(input({
            catalogue: [component('case', 'PC Case', {})],
            offers: [offer('case-offer', 'case', 100)],
            requirements: { requiredCategories: ['Case'] },
        }));
        assert.equal(result.status, 'success');
        if (result.status !== 'success') return;
        assert.equal(result.candidates[0].components[0].category, 'Case');
    });

    it('keeps candidate order deterministic: total ascending, then component ids', () => {
        const result = findCandidates(input({ budgetBani: 100_000 }));
        assert.equal(result.status, 'success');
        if (result.status !== 'success') return;
        const totals = result.candidates.map(candidate => candidate.totalBani);
        assert.deepEqual(totals, [...totals].sort((a, b) => a - b));
        for (const candidate of result.candidates) {
            assert.equal(candidate.totalBani,
                candidate.components.reduce((sum, part) => sum + part.priceBani, 0));
        }
    });
});
