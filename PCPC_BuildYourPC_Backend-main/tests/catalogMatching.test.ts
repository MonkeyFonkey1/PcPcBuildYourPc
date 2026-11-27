import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { matchCandidate } from '../src/domain/catalog/matching';
import { mergeSpecs, mergedProvenance } from '../src/domain/catalog/merge';
import { ExistingComponentIdentity } from '../src/domain/catalog/matching';

function existing(overrides: Partial<ExistingComponentIdentity>): ExistingComponentIdentity {
    return {
        _id: overrides._id ?? 'c1',
        type: overrides.type ?? 'GPU',
        brand: overrides.brand ?? 'ASUS',
        modelName: overrides.modelName ?? 'Dual RTX 4060',
        mpn: overrides.mpn,
        gtin: overrides.gtin,
        aliases: overrides.aliases,
        provenance: overrides.provenance,
    };
}

describe('matchCandidate', () => {
    it('matches exact brand+MPN', () => {
        const result = matchCandidate(
            { type: 'GPU', brand: 'ASUS', modelName: 'Dual RTX 4060 OC', mpn: 'DUAL-RTX4060-O8G' },
            [existing({ mpn: 'DUAL-RTX4060-O8G' })]
        );
        assert.equal(result.status, 'matched');
        assert.deepEqual(result.componentIds, ['c1']);
    });

    it('matches compatible GTIN evidence', () => {
        const result = matchCandidate(
            { type: 'RAM', brand: 'Corsair', modelName: 'Vengeance LPX 16GB', gtin: ['8890202214603'] },
            [existing({ type: 'RAM', brand: 'Corsair', modelName: 'Vengeance LPX 2x8', gtin: ['8890202214603'] })]
        );
        assert.equal(result.status, 'matched');
    });

    it('matches reviewed aliases', () => {
        const result = matchCandidate(
            { type: 'CPU', brand: 'AMD', modelName: 'Ryzen 5 7600', mpn: '100-000923' },
            [existing({ type: 'CPU', brand: 'AMD', modelName: 'Ryzen 5 7600', aliases: ['100-000923'] })]
        );
        assert.equal(result.status, 'matched');
    });

    it('reports a conflict when the same MPN exists under a different brand', () => {
        const result = matchCandidate(
            { type: 'PSU', brand: 'Gigabyte', modelName: 'P650B', mpn: 'GP-P650B' },
            [existing({ type: 'PSU', brand: 'Cooler Master', modelName: 'MWE 650', mpn: 'GP-P650B' })]
        );
        assert.equal(result.status, 'conflict');
        assert.match(result.reasons[0], /cross-brand merge is not allowed/);
    });

    it('never matches a different MPN despite a similar model name', () => {
        const result = matchCandidate(
            { type: 'GPU', brand: 'ASUS', modelName: 'Dual RTX 4060', mpn: 'OTHER-MPN' },
            [existing({ mpn: 'DUAL-RTX4060-O8G' })]
        );
        assert.equal(result.status, 'unmatched');
    });

    it('reports ambiguity when several same-brand components share the identity', () => {
        const result = matchCandidate(
            { type: 'RAM', brand: 'Corsair', modelName: 'Vengeance LPX', gtin: ['8890202214603'] },
            [
                existing({ _id: 'a', type: 'RAM', brand: 'Corsair', gtin: ['8890202214603'] }),
                existing({ _id: 'b', type: 'RAM', brand: 'Corsair', gtin: ['8890202214603'] }),
            ]
        );
        assert.equal(result.status, 'ambiguous');
        assert.deepEqual(result.componentIds, ['a', 'b']);
    });

    it('reports a conflict when GTIN evidence carries a different brand', () => {
        const result = matchCandidate(
            { type: 'RAM', brand: 'Kingston', modelName: 'Fury Beast', gtin: ['8890202214603'] },
            [existing({ type: 'RAM', brand: 'Corsair', gtin: ['8890202214603'] })]
        );
        assert.equal(result.status, 'conflict');
        assert.match(result.reasons[0], /brands differ/);
    });

    it('downgrades name similarity to a suggestion when no identifiers decide', () => {
        const result = matchCandidate(
            { type: 'GPU', brand: 'ASUS', modelName: 'Dual RTX 4060 OC Edition' },
            [existing({ mpn: 'DUAL-RTX4060-O8G' })]
        );
        assert.equal(result.status, 'suggested');
        assert.match(result.reasons[0], /review candidate only/);
    });

    it('returns unmatched for an empty catalogue', () => {
        const result = matchCandidate(
            { type: 'PSU', brand: 'Corsair', modelName: 'CX650', mpn: 'CP-9020220-EU' },
            []
        );
        assert.equal(result.status, 'unmatched');
    });
});

describe('mergeSpecs', () => {
    it('lets an approved correction keep its effective value', () => {
        const merge = mergeSpecs(
            {
                specs: { coreCount: 6 },
                provenance: {
                    sourceType: 'icecat',
                    reviewStatus: 'reviewed',
                    corrections: [{
                        field: 'coreCount',
                        originalValue: 12,
                        correctedValue: 6,
                        correctedAt: new Date('2026-01-01'),
                    }],
                },
            },
            { coreCount: 12 }
        );
        assert.equal(merge.specs.coreCount, 6);
        assert.deepEqual(merge.protectedFields, ['coreCount']);
        assert.deepEqual(merge.conflicts, []);
    });

    it('does not replace a known value with a missing import', () => {
        const merge = mergeSpecs({ specs: { coreCount: 6 } }, { threadCount: 12, tdpW: undefined });
        assert.equal(merge.specs.coreCount, 6);
        assert.equal(merge.specs.threadCount, 12);
        assert.equal('tdpW' in merge.specs, false);
    });

    it('stages conflicting facts instead of applying them', () => {
        const merge = mergeSpecs({ specs: { coreCount: 6 } }, { coreCount: 8 });
        assert.equal(merge.specs.coreCount, 6);
        assert.deepEqual(merge.conflicts, [{ field: 'coreCount', existingValue: 6, importedValue: 8 }]);
    });

    it('accepts an import when the existing value is missing', () => {
        const merge = mergeSpecs({ specs: {} }, { coreCount: 6 });
        assert.equal(merge.specs.coreCount, 6);
        assert.deepEqual(merge.conflicts, []);
    });
});

describe('mergedProvenance', () => {
    it('stamps new provenance as unverified, never as reviewed', () => {
        const provenance = mergedProvenance(undefined, {
            sourceType: 'icecat',
            sourceName: 'Open Icecat',
            collectedAt: new Date('2026-05-01'),
        });
        assert.equal(provenance.reviewStatus, 'unverified');
        assert.equal(provenance.sourceName, 'Open Icecat');
    });

    it('never promotes legacy AI facts into verified source data', () => {
        const provenance = mergedProvenance(
            { sourceType: 'chatgpt', reviewStatus: 'unverified' },
            { sourceType: 'icecat', sourceName: 'Open Icecat' }
        );
        assert.equal(provenance.sourceType, 'chatgpt');
        assert.equal(provenance.reviewStatus, 'unverified');
    });
});
