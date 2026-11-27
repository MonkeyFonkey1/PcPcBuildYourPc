import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    MigrationCounters,
    findIdentifierConflicts,
    planLegacyComponentMigration,
    recordPlan,
} from '../src/domain/catalog/legacyComponentMigration';

function legacyFixture(overrides: Record<string, unknown> = {}) {
    return {
        _id: 'id-1',
        type: 'CPU',
        brand: 'AMD',
        modelName: 'Ryzen 5 5600',
        price: 700,
        specs: { socket: 'AM4' },
        timestamp: new Date('2025-01-15'),
        ...overrides,
    };
}

function emptyCounters(): MigrationCounters {
    return {
        scanned: 0,
        alreadyMigrated: 0,
        toStamp: 0,
        typeNormalizations: 0,
        invalid: 0,
        invalidSamples: [],
    };
}

describe('planLegacyComponentMigration', () => {
    it('stamps legacy records as unverified without touching price or identifiers', () => {
        const doc = legacyFixture();
        const plan = planLegacyComponentMigration(doc);

        assert.equal(plan.kind, 'stamp-provenance');
        if (plan.kind !== 'stamp-provenance') return;
        assert.equal(plan.provenance.sourceType, 'legacy');
        assert.equal(plan.provenance.reviewStatus, 'unverified');
        assert.deepEqual(plan.provenance.corrections, []);
        assert.equal(plan.provenance.collectedAt?.toISOString(), '2025-01-15T00:00:00.000Z');
        assert.equal(plan.typeNormalization, undefined);
        // The plan never proposes a price change or invented identifiers.
        assert.equal('price' in plan, false);
        assert.equal('mpn' in plan, false);
    });

    it('is idempotent: stamped documents plan as already-migrated', () => {
        const doc = legacyFixture({
            provenance: { sourceType: 'legacy', reviewStatus: 'unverified', corrections: [] },
        });
        assert.equal(planLegacyComponentMigration(doc).kind, 'already-migrated');
    });

    it('never replaces existing provenance, even without a sourceType', () => {
        const partial = legacyFixture({
            provenance: {
                sourceName: 'Icecat',
                corrections: [{ field: 'lengthMm', originalValue: 276, correctedValue: 267 }],
            },
        });
        assert.equal(planLegacyComponentMigration(partial).kind, 'already-migrated');
    });

    it('proposes the documented category-name normalizations only', () => {
        const pcCase = planLegacyComponentMigration(legacyFixture({ type: 'PC Case' }));
        assert.equal(pcCase.kind, 'stamp-provenance');
        assert.deepEqual(
            (pcCase as any).typeNormalization,
            { from: 'PC Case', to: 'Case' }
        );

        const psu = planLegacyComponentMigration(legacyFixture({ type: 'Power Supply' }));
        assert.deepEqual((psu as any).typeNormalization, { from: 'Power Supply', to: 'PSU' });

        const storage = planLegacyComponentMigration(legacyFixture({ type: 'Storage' }));
        assert.equal((storage as any).typeNormalization, undefined);
    });

    it('reports malformed records instead of migrating them', () => {
        const missingName = planLegacyComponentMigration(legacyFixture({ modelName: '' }));
        assert.equal(missingName.kind, 'invalid');
        assert.deepEqual((missingName as any).reasons, ['missing or empty modelName']);

        const badSpecs = planLegacyComponentMigration(legacyFixture({ specs: 'socket=AM4' }));
        assert.equal(badSpecs.kind, 'invalid');

        const badPrice = planLegacyComponentMigration(legacyFixture({ price: '700' }));
        assert.equal(badPrice.kind, 'invalid');
    });

    it('counts actions and keeps a bounded invalid sample', () => {
        const counters = emptyCounters();
        recordPlan(counters, legacyFixture(), planLegacyComponentMigration(legacyFixture()));
        recordPlan(
            counters,
            legacyFixture({ type: 'PC Case' }),
            planLegacyComponentMigration(legacyFixture({ type: 'PC Case' }))
        );
        recordPlan(
            counters,
            legacyFixture({ modelName: '' }),
            planLegacyComponentMigration(legacyFixture({ modelName: '' }))
        );

        assert.deepEqual(counters, {
            scanned: 3,
            alreadyMigrated: 0,
            toStamp: 2,
            typeNormalizations: 1,
            invalid: 1,
            invalidSamples: [{ modelName: '', reasons: ['missing or empty modelName'] }],
        });
    });

    it('detects duplicate identifiers before unique indexes are created', () => {
        const conflicts = findIdentifierConflicts([
            { mpn: 'CMK16GX5M2B5600C40' },
            { mpn: 'CMK16GX5M2B5600C40' },
            { mpn: 'OTHER-1' },
            { gtin: ['5941234567890'] },
            { gtin: ['5941234567890'] },
        ]);
        assert.deepEqual(conflicts.mpn, { CMK16GX5M2B5600C40: 2 });
        assert.deepEqual(conflicts.gtin, { '5941234567890': 2 });
    });

    it('ignores absent identifiers so missing values never collide', () => {
        const conflicts = findIdentifierConflicts([{}, {}, { mpn: '' }]);
        assert.deepEqual(conflicts, { mpn: {}, gtin: {} });
    });
});
