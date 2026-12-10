import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findCandidates } from '../src/domain/builds/optimizer';
import {
    hasFullUpgradabilityEvidence,
    upgradabilityEvidence,
} from '../src/domain/builds/buildRanking';
import { ComponentRecord } from '../src/domain/compatibility/componentRecord';
import { OptimizerInput } from '../src/domain/builds/optimizerContract';

// Stage 4 prompt 2: deterministic ranking from structured priorities.
// Budget, compatibility, offer eligibility and locks stay hard constraints;
// only the order of feasible candidates changes. Fixtures are small enough
// to check by hand: two motherboards that differ in memory slots and price,
// one identical RAM kit for both.

function motherboard(id: string, overrides: Record<string, unknown> = {}): ComponentRecord {
    return {
        _id: id,
        type: 'Motherboard',
        modelName: `MB ${id}`,
        price: 0,
        provenance: { sourceType: 'manufacturer', reviewStatus: 'reviewed' },
        specs: {
            memoryModuleFormat: 'DIMM',
            socket: 'AM5',
            formFactor: 'ATX',
            memoryType: 'DDR5',
            memorySlots: 2,
            maxMemoryGb: 128,
            sataPorts: 2,
            gpuSlots: ['PCIe 5.0 x16'],
            m2Slots: [{ protocols: ['NVMe'], lengthsMm: [80] }],
            ...overrides,
        },
    } as unknown as ComponentRecord;
}

function ramKit(id: string, overrides: Record<string, unknown> = {}): ComponentRecord {
    return {
        _id: id,
        type: 'RAM',
        modelName: `RAM ${id}`,
        price: 0,
        provenance: { sourceType: 'manufacturer', reviewStatus: 'reviewed' },
        specs: {
            memoryType: 'DDR5',
            capacityGb: 16,
            moduleCount: 2,
            moduleFormat: 'DIMM',
            heightMm: 33,
            ...overrides,
        },
    } as unknown as ComponentRecord;
}

const MB_CHEAP = 'mb-cheap';
const MB_EXPANSIVE = 'mb-expansive';
const RAM_KIT = 'ram-kit';

function input(overrides: {
    catalogue?: ComponentRecord[];
    rankingPriorities?: string[];
} = {}): OptimizerInput {
    const catalogue = overrides.catalogue ?? [
        motherboard(MB_CHEAP, { memorySlots: 2 }),
        motherboard(MB_EXPANSIVE, { memorySlots: 4 }),
        ramKit(RAM_KIT),
    ];
    return {
        catalogue,
        offers: catalogue.map(component => ({
            offerId: `offer-${component._id}`,
            componentId: component._id as string,
            price: { amountBani: component._id === MB_EXPANSIVE ? 120_000 : 100_000, currency: 'RON' },
            availability: 'in_stock' as const,
        })),
        requirements: {
            requiredCategories: ['Motherboard', 'RAM'],
            ...(overrides.rankingPriorities ? { rankingPriorities: overrides.rankingPriorities } : {}),
        },
        budgetBani: 1_000_000,
    };
}

function ranking(result: ReturnType<typeof findCandidates>): { componentIds: string[]; reasons: string[] }[] {
    assert.equal(result.status, 'success');
    if (result.status !== 'success') return [];
    return result.candidates.map(candidate => ({
        componentIds: candidate.components.map(part => part.componentId).sort(),
        reasons: candidate.rankingReasons,
    }));
}

describe('optimizer ranking with evidence', () => {
    it('orders by upgradability evidence before price when asked', () => {
        const result = findCandidates(input({ rankingPriorities: ['upgradability', 'price'] }));
        const ordered = ranking(result);
        assert.equal(ordered.length, 2);
        // The 4-slot motherboard has 2 free RAM slots and wins despite
        // costing 20 000 bani more.
        assert.ok(ordered[0].componentIds.includes(MB_EXPANSIVE));
        assert.ok(ordered[0].reasons[0].includes('2 free RAM slot(s)'));
        assert.ok(ordered[1].componentIds.includes(MB_CHEAP));
        assert.ok(ordered[1].reasons[0].includes('0 free RAM slot(s)'));
        assert.match(ordered[0].reasons.at(-1)!, /2200\.00 RON: 200\.00 RON above the lowest-priced build found \(2000\.00 RON\)/);
        assert.match(ordered[1].reasons.at(-1)!, /Lowest parts total 2000\.00 RON/);
    });

    it('compares prices against all feasible builds when only the top-ranked build is returned', () => {
        const request = input({ rankingPriorities: ['upgradability', 'price'] });
        const ordered = ranking(findCandidates({ ...request, limits: { maxCandidates: 1 } }));
        assert.equal(ordered.length, 1);
        assert.ok(ordered[0].componentIds.includes(MB_EXPANSIVE));
        assert.match(ordered[0].reasons.at(-1)!, /200\.00 RON above the lowest-priced build found \(2000\.00 RON\)/);
    });

    it('keeps price-first ordering without priorities and with the price priority', () => {
        for (const request of [input(), input({ rankingPriorities: ['price'] })]) {
            const ordered = ranking(findCandidates(request));
            assert.ok(ordered[0].componentIds.includes(MB_CHEAP));
            assert.equal(ordered[0].reasons.length, 1);
        }
    });

    it('falls back to price with an explanation when upgradability evidence is missing', () => {
        // gpuSlots is not compatibility-relevant here (no GPU is selected),
        // so both boards stay selectable but neither shows complete
        // expansion facts.
        const catalogue = [
            motherboard(MB_CHEAP, { gpuSlots: undefined }),
            motherboard(MB_EXPANSIVE, { memorySlots: 4, gpuSlots: undefined }),
            ramKit(RAM_KIT),
        ];
        const result = findCandidates(input({
            catalogue,
            rankingPriorities: ['upgradability', 'price'],
        }));
        const ordered = ranking(result);
        // Neither side shows complete expansion facts, so the priority is a
        // documented gap and the exact total decides.
        assert.ok(ordered[0].componentIds.includes(MB_CHEAP));
        assert.ok(ordered[0].reasons[0].includes("'upgradability' ranking needs expansion facts"));
    });

    it('uses the same fallback for every build when feasible expansion evidence is mixed', () => {
        const incompleteId = 'mb-unknown';
        const catalogue = [
            motherboard(MB_CHEAP),
            motherboard(MB_EXPANSIVE, { memorySlots: 4 }),
            motherboard(incompleteId, { gpuSlots: undefined }),
            ramKit(RAM_KIT),
        ];
        const request = input({ catalogue, rankingPriorities: ['upgradability', 'price'] });
        const offers = request.offers.map(offer => offer.componentId === incompleteId
            ? { ...offer, price: { ...offer.price, amountBani: 110_000 } }
            : offer);
        const ordered = ranking(findCandidates({ ...request, offers }));
        assert.deepEqual(ordered.map(candidate => candidate.componentIds[0]),
            [MB_CHEAP, incompleteId, MB_EXPANSIVE]);
        assert.ok(ordered.every(candidate => candidate.reasons[0].includes('ranking falls back to price')));

        const bounded = ranking(findCandidates({ ...request, offers, limits: { maxCandidates: 1 } }));
        assert.deepEqual(bounded, ordered.slice(0, 1));
    });

    it('explains performance and quietness as gaps and falls back to price', () => {
        const result = findCandidates(input({
            rankingPriorities: ['performance', 'quietness', 'price'],
        }));
        const ordered = ranking(result);
        assert.ok(ordered[0].componentIds.includes(MB_CHEAP));
        assert.match(ordered[0].reasons[0], /'performance' ranking needs measured workload benchmarks/);
        assert.match(ordered[0].reasons[1], /'quietness' ranking needs measured noise data/);
        assert.ok(ordered[0].reasons[2].includes('Lowest parts total'));
    });

    it('uses the next priority when the first one ties', () => {
        const catalogue = [
            motherboard(MB_CHEAP, { memorySlots: 4 }),
            motherboard(MB_EXPANSIVE, { memorySlots: 4 }),
            ramKit(RAM_KIT),
        ];
        const result = findCandidates(input({
            catalogue,
            rankingPriorities: ['upgradability', 'price'],
        }));
        const ordered = ranking(result);
        assert.ok(ordered[0].componentIds.includes(MB_CHEAP));
        assert.ok(ordered[0].reasons[0].includes('2 free RAM slot(s)'));
    });

    it('keeps the ranking stable when the input arrays are shuffled', () => {
        const base = ranking(findCandidates(input({ rankingPriorities: ['upgradability', 'price'] })));
        const shuffledCatalogue = [...input().catalogue].reverse();
        const shuffled = findCandidates(input({
            catalogue: shuffledCatalogue,
            rankingPriorities: ['upgradability', 'price'],
        }));
        assert.deepEqual(ranking(shuffled), base);
    });
});

describe('upgradability evidence', () => {
    it('accounts the installed kit, storage interface and GPU against the board', () => {
        const evidence = upgradabilityEvidence([
            motherboard('mb', { memorySlots: 4, gpuSlots: ['x16', 'x16'] }),
            ramKit('ram', { moduleCount: 2 }),
            {
                _id: 'ssd', type: 'Storage', modelName: 'ssd', price: 0,
                provenance: { sourceType: 'manufacturer', reviewStatus: 'reviewed' },
                specs: { interface: 'NVMe PCIe 4.0 x4' },
            } as unknown as ComponentRecord,
            {
                _id: 'gpu', type: 'GPU', modelName: 'gpu', price: 0,
                provenance: { sourceType: 'manufacturer', reviewStatus: 'reviewed' },
                specs: { vramGb: 16 },
            } as unknown as ComponentRecord,
        ]);
        assert.deepEqual(evidence, { freeMemorySlots: 2, freeM2Slots: 0, freeGpuSlots: 1 });
    });

    it('keeps the gap honest when a fact is unknown', () => {
        const unknownInterface = upgradabilityEvidence([
            motherboard('mb'),
            {
                _id: 'ssd', type: 'Storage', modelName: 'ssd', price: 0,
                provenance: { sourceType: 'manufacturer', reviewStatus: 'reviewed' },
                specs: {},
            } as unknown as ComponentRecord,
        ]);
        assert.equal(unknownInterface.freeM2Slots, undefined);
        assert.equal(hasFullUpgradabilityEvidence(unknownInterface), false);
    });
});
