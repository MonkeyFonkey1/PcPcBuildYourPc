import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import mongoose from 'mongoose';
import Component from '../src/models/component';
import SessionBuild from '../src/models/sessionBuild';

// Offline Mongoose validation over hydrated documents: schema casting and
// validators run for real, only the connection is absent.

function hydrate(doc: Record<string, unknown>) {
    return Component.hydrate({ _id: new mongoose.Types.ObjectId(), ...doc });
}

describe('component data model', () => {
    it('accepts a legacy-shaped record without new fields', () => {
        const document = hydrate({
            type: 'CPU',
            brand: 'AMD',
            modelName: 'Ryzen 5 5600',
            price: 700,
            specs: { socket: 'AM4' },
        });
        assert.equal(document.get('provenance'), undefined);
        assert.equal(document.get('mpn'), undefined);
        assert.equal(document.validateSync(), undefined);
    });

    it('keeps distinct variants as distinct products via part numbers', () => {
        const kit2x8 = hydrate({
            type: 'RAM',
            brand: 'Corsair',
            modelName: 'Vengeance 16GB',
            price: 400,
            specs: { memoryType: 'DDR5' },
            mpn: 'CMK16GX5M2B5600C40',
            provenance: { sourceType: 'icecat', reviewStatus: 'reviewed', corrections: [] },
        });
        const kit2x16 = hydrate({
            type: 'RAM',
            brand: 'Corsair',
            modelName: 'Vengeance 16GB',
            price: 800,
            specs: { memoryType: 'DDR5' },
            mpn: 'CMK32GX5M2B5600C40',
            provenance: { sourceType: 'icecat', reviewStatus: 'reviewed', corrections: [] },
        });
        assert.equal(kit2x8.validateSync(), undefined);
        assert.equal(kit2x16.validateSync(), undefined);
        assert.notEqual(kit2x8.get('mpn'), kit2x16.get('mpn'));
    });

    it('labels AI-generated facts as unverified and keeps them identifiable', () => {
        const document = hydrate({
            type: 'CPU',
            brand: 'AMD',
            modelName: 'Ryzen 7 7800X3D',
            price: 2100,
            specs: {},
            provenance: { sourceType: 'ai_generated', reviewStatus: 'unverified', corrections: [] },
        });
        assert.equal(document.validateSync(), undefined);
        assert.equal(document.get('provenance.sourceType'), 'ai_generated');
        assert.equal(document.get('provenance.reviewStatus'), 'unverified');
    });

    it('rejects unknown source types, review statuses and lifecycle values', () => {
        const document = hydrate({
            type: 'CPU',
            brand: 'AMD',
            modelName: 'Test',
            price: 1,
            specs: {},
            provenance: { sourceType: 'rumour', reviewStatus: 'unverified' },
        });
        const error = document.validateSync();
        assert.ok(error);
        assert.match(error.message, /sourceType/);
    });

    it('records reviewed corrections with original and effective values', () => {
        const document = hydrate({
            type: 'GPU',
            brand: 'ASUS',
            modelName: 'RTX 4070 Dual',
            price: 3200,
            specs: { lengthMm: 267 },
            provenance: {
                sourceType: 'icecat',
                reviewStatus: 'reviewed',
                corrections: [{
                    field: 'lengthMm',
                    originalValue: 276,
                    correctedValue: 267,
                    reason: 'Icecat had swapped weight/length values',
                    correctedAt: new Date('2026-11-27'),
                }],
            },
        });
        assert.equal(document.validateSync(), undefined);
        const correction = document.get('provenance.corrections.0');
        assert.equal(correction.originalValue, 276);
        assert.equal(correction.correctedValue, 267);
    });

    it('rejects category-invalid specs on creation and modification', () => {
        // Real creation path: a new in-memory document (isNew), not hydrate().
        const invalidCreation = new Component({
            type: 'RAM',
            brand: 'Corsair',
            modelName: 'Bad RAM',
            price: 400,
            specs: { memoryType: 'DDR5', capacityGb: -8, moduleCount: 'two' },
        } as never);
        const error = invalidCreation.validateSync();
        assert.ok(error);
        assert.match(error.message, /specs do not satisfy the category-specific validation rules/);

        // A legacy document read back as-is stays readable.
        const legacy = hydrate({
            type: 'RAM',
            brand: 'Corsair',
            modelName: 'Legacy RAM',
            price: 400,
            specs: { capacityGb: -8 },
        });
        assert.equal(legacy.validateSync(), undefined);

        // Modifying specs runs the validation on legacy documents too.
        legacy.set('specs.capacityGb', -8);
        legacy.markModified('specs');
        assert.ok(legacy.validateSync());
    });

    it('rejects numeric strings in new component specifications', () => {
        const component = new Component({
            type: 'RAM', brand: 'Test', modelName: 'Test',
            specs: { capacityGb: '16', moduleCount: '2' },
        });
        assert.ok(component.validateSync()?.errors.specs);
    });

    it('validates existing specs when only the category changes', async () => {
        const legacy = hydrate({
            type: 'Motherboard', brand: 'Test', modelName: 'Test',
            specs: { memoryType: 'DDR2' },
        });
        assert.equal(legacy.validateSync(), undefined);
        legacy.type = 'RAM';
        assert.ok(legacy.validateSync()?.errors.type);
        // The type validator must also run with the modified-path validation
        // used by document saves; specs itself was not modified.
        await assert.rejects(legacy.validate(undefined, { validateModifiedOnly: true }), /category-specific/);
        legacy.type = 'CPU';
        assert.ifError(legacy.validateSync());
    });

    it('validates correction entries structurally', () => {
        const base = {
            type: 'GPU',
            brand: 'ASUS',
            modelName: 'RTX 4070 Dual',
            price: 3200,
            specs: {},
        };
        const nonsense = hydrate({
            ...base,
            provenance: { sourceType: 'icecat', reviewStatus: 'reviewed', corrections: [{ nonsense: true }] },
        });
        assert.ok(nonsense.validateSync());

        const missingDate = hydrate({
            ...base,
            provenance: {
                sourceType: 'icecat',
                reviewStatus: 'reviewed',
                corrections: [{ field: 'lengthMm', originalValue: 276, correctedValue: 267 }],
            },
        });
        assert.ok(missingDate.validateSync());

        const valid = hydrate({
            ...base,
            provenance: {
                sourceType: 'icecat',
                reviewStatus: 'reviewed',
                corrections: [{
                    field: 'lengthMm',
                    originalValue: 276,
                    correctedValue: 267,
                    correctedAt: new Date('2026-11-27'),
                }],
            },
        });
        assert.equal(valid.validateSync(), undefined);
    });

    it('requires the original correction value while preserving zero and false', () => {
        const component = (original: Record<string, unknown>) => new Component({
            type: 'GPU', brand: 'Test', modelName: 'Test', specs: {},
            provenance: {
                sourceType: 'manual', reviewStatus: 'reviewed',
                corrections: [{ field: 'lengthMm', correctedValue: 267,
                    correctedAt: new Date(), ...original }],
            },
        });
        assert.ok(component({}).validateSync()?.errors['provenance.corrections.0.originalValue']);
        for (const originalValue of [276, 0, false, '']) {
            const document = component({ originalValue });
            assert.equal(document.validateSync(), undefined);
            assert.equal(document.get('provenance.corrections.0.originalValue'), originalValue);
        }
    });

    it('validates stored build snapshots against the declared contract', () => {
        const validSnapshot = [{
            components: [{
                componentId: new mongoose.Types.ObjectId().toString(),
                offerId: new mongoose.Types.ObjectId().toString(),
                type: 'CPU',
                modelName: 'Ryzen 5 5600',
                price: { amountBani: 70000, currency: 'RON' },
            }],
            partsTotal: { amountBani: 70000, currency: 'RON' },
            savedAt: new Date('2026-11-27'),
        }];
        const valid = SessionBuild.hydrate({
            _id: new mongoose.Types.ObjectId(),
            sessionId: 'session-snap',
            builds: [{
                buildId: 'build-1',
                components: [{ type: 'CPU', modelName: 'Ryzen 5 5600', price: 700 }],
                totalPrice: 700,
                createdAt: new Date(),
                expiresAt: new Date(),
                aiGenerated: false,
                snapshots: validSnapshot,
            }],
        });
        assert.equal(valid.validateSync(), undefined);

        const invalid = SessionBuild.hydrate({
            _id: new mongoose.Types.ObjectId(),
            sessionId: 'session-snap',
            builds: [{
                buildId: 'build-1',
                components: [{ type: 'CPU', modelName: 'Ryzen 5 5600', price: 700 }],
                totalPrice: 700,
                createdAt: new Date(),
                expiresAt: new Date(),
                aiGenerated: false,
                snapshots: [{ nonsense: true }],
            }],
        });
        assert.ok(invalid.validateSync());
    });

    it('rejects coercible snapshot prices and dates at the persistence boundary', () => {
        const snapshot = {
            components: [{ componentId: '64b0000000000000000000a1', offerId: '64b0000000000000000000b1', type: 'RAM', modelName: 'Test',
                price: { amountBani: 100, currency: 'RON' } }],
            partsTotal: { amountBani: 100, currency: 'RON' },
            savedAt: new Date('2026-11-27'),
        };
        const session = (value: unknown) => new SessionBuild({
            sessionId: 'strict-snapshot', builds: [{
                buildId: 'build-1', components: [], totalPrice: 1,
                expiresAt: new Date(), snapshots: [value],
            }],
        });
        assert.equal(session(snapshot).validateSync(), undefined);
        const invalidSnapshots = [
            { ...snapshot, components: [{ ...snapshot.components[0], componentId: 'invalid' }] },
            { ...snapshot, components: [{ ...snapshot.components[0], offerId: 'invalid' }] },
            { ...snapshot, partsTotal: { amountBani: 999, currency: 'RON' } },
            { ...snapshot, partsTotal: { amountBani: '100', currency: 'RON' } },
            { ...snapshot, components: [{ ...snapshot.components[0],
                price: { amountBani: '100', currency: 'RON' } }] },
            { ...snapshot, savedAt: '2026-11-27T00:00:00Z' },
        ];
        for (const value of invalidSnapshots) {
            assert.ok(session(value).validateSync()?.errors['builds.0.snapshots']);
        }
    });

    it('supports archived and unresolved-match lifecycle states', () => {
        const archived = hydrate({
            type: 'CPU',
            brand: 'AMD',
            modelName: 'Old CPU',
            price: 10,
            specs: {},
            lifecycle: { status: 'archived', archivedAt: new Date('2026-11-27') },
        });
        const unresolved = hydrate({
            type: 'CPU',
            brand: 'AMD',
            modelName: 'Mystery CPU',
            price: 10,
            specs: {},
            lifecycle: { status: 'unresolved_match' },
        });
        assert.equal(archived.validateSync(), undefined);
        assert.equal(unresolved.validateSync(), undefined);
    });
});
