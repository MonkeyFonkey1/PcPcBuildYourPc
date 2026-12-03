import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import mongoose from 'mongoose';
import SessionBuild from '../src/models/sessionBuild';
import Component from '../src/models/component';
import * as sessions from '../src/repositories/sessionBuildRepository';
import * as components from '../src/repositories/componentRepository';
import { BadRequestError } from '../src/errors/applicationErrors';

const originalFindOne = SessionBuild.findOne;
const originalUpsert = SessionBuild.findOneAndUpdate;
const originalComponentFind = Component.find;
const originalComponentFindById = Component.findById;
const originalComponentUpdate = Component.findByIdAndUpdate;

afterEach(() => {
    SessionBuild.findOne = originalFindOne;
    SessionBuild.findOneAndUpdate = originalUpsert;
    Component.find = originalComponentFind;
    Component.findById = originalComponentFindById;
    Component.findByIdAndUpdate = originalComponentUpdate;
});

function fixture() {
    const document = SessionBuild.hydrate({
        _id: new mongoose.Types.ObjectId(), __v: 3, sessionId: 'synthetic',
        builds: [{
            _id: new mongoose.Types.ObjectId(), buildId: 'build-1',
            components: [{ _id: new mongoose.Types.ObjectId(), type: 'CPU', modelName: 'CPU (1)', price: 10 }],
            totalPrice: 10, createdAt: new Date('2026-11-01'), expiresAt: new Date('2026-12-01'), aiGenerated: false,
        }],
    });
    let saves = 0;
    document.save = async () => { saves++; return document; };
    // Mock only the model queries, retaining real offline Mongoose casting,
    // tracking, subdocument serialization and change generation.
    Object.assign(SessionBuild, {
        findOne: async () => document,
        findOneAndUpdate: async () => document,
    });
    return { document, saves: () => saves };
}

function assertPlain(builds: sessions.BuildRecord[]) {
    assert.equal(Object.getPrototypeOf(builds), Array.prototype);
    assert.equal(Object.getPrototypeOf(builds[0]), Object.prototype);
    assert.equal(Object.getPrototypeOf(builds[0].components[0]), Object.prototype);
    assert.equal(builds[0] instanceof mongoose.Document, false);
    assert.equal(builds[0].components[0] instanceof mongoose.Document, false);
    assert.ok(builds[0].createdAt instanceof Date);
}

describe('session persistence boundary', () => {
    for (const operation of ['upsertAndSaveBuilds', 'updateBuildsIfFound'] as const) {
        it(`${operation} passes detached plain records and preserves ids/dates/JSON`, async () => {
            const { document, saves } = fixture();
            const original = document.toJSON();
            const originalId = String(document.get('builds.0._id'));
            const result = await sessions[operation]('synthetic', builds => {
                assertPlain(builds);
                builds[0].totalPrice = 25;
                assert.equal(document.builds[0].totalPrice, 10);
            });
            assert.ok(result);
            assert.equal(saves(), 1);
            assert.equal(document.builds[0].totalPrice, 25);
            assert.equal(String(result.builds[0]._id), originalId);
            assert.equal(JSON.stringify(result), JSON.stringify(document));
            assert.equal(result.builds[0].createdAt.toISOString(), original.builds[0].createdAt.toISOString());
            assert.equal(result.builds[0] instanceof mongoose.Document, false);
            // Existing array-index edits retain version-aware save semantics.
            assert.equal(document.getChanges().$set?.['builds.0.totalPrice'], 25);
            assert.equal(document.getChanges().$set?.['builds.0'], undefined);
        });
    }

    it('version-guards snapshot history changes and reports a safe conflict', async () => {
        const { document } = fixture();
        document.save = async () => {
            assert.equal(document.getChanges().$inc?.__v, 1);
            throw new mongoose.Error.VersionError(document, 3, ['builds.0.snapshots']);
        };
        await assert.rejects(sessions.updateBuildsIfFound('synthetic', builds => {
            builds[0].snapshots = [{ components: [], partsTotal: null, savedAt: new Date() }];
        }), { statusCode: 409 });
    });

    it('keeps concurrent-friendly append semantics instead of overwriting the full builds array', async () => {
        const { document } = fixture();
        await sessions.upsertAndSaveBuilds('synthetic', builds => {
            builds.push({ buildId: 'build-2', components: [], totalPrice: 0,
                createdAt: new Date(), expiresAt: new Date(), aiGenerated: true });
        });
        const changes = document.getChanges();
        assert.ok(changes.$push?.builds);
        assert.equal(changes.$set?.builds, undefined);
        assert.equal(document.builds.length, 2);
        assert.equal(document.builds[1].buildId, 'build-2');
    });

    it('keeps full build replacement at its index rather than overwriting concurrent additions', async () => {
        const { document } = fixture();
        await sessions.upsertAndSaveBuilds('synthetic', builds => {
            const { _id: ignoredId, ...replacement } = builds[0];
            builds[0] = { ...replacement, totalPrice: 40 };
        });
        assert.ok(document.getChanges().$set?.['builds.0']);
        assert.equal(document.getChanges().$set?.builds, undefined);
    });

    it('preserves deletion semantics and does not save rejected mutations', async () => {
        const { document, saves } = fixture();
        await assert.rejects(sessions.updateBuildsIfFound('synthetic', builds => {
            builds.splice(0, 1); throw new Error('build not found');
        }), /build not found/);
        assert.equal(saves(), 0);
        assert.equal(document.builds.length, 1);
        await sessions.updateBuildsIfFound('synthetic', builds => { builds.splice(0, 1); });
        assert.equal(saves(), 1);
        assert.equal(document.builds.length, 0);
    });
});

describe('component lookup contracts', () => {
    it('keeps exact lookup names literal, including regex punctuation and casing', async () => {
        let captured: unknown;
        Object.assign(Component, { find: (query: unknown) => {
            captured = query; return { lean: async () => [] };
        } });
        await components.findByExactModelNames(['CPU (1)', 'GPU+', 'Model.X', 'RAM[kit]']);
        assert.deepEqual(captured, { modelName: { $in: ['CPU (1)', 'GPU+', 'Model.X', 'RAM[kit]'] } });
    });

    it('leaves the distinct legacy whole-session regex lookup unchanged', async () => {
        let captured: unknown;
        Object.assign(Component, { find: (query: unknown) => {
            captured = query; return { lean: async () => [] };
        } });
        await components.findByModelNames(['test cpu']);
        assert.deepEqual(captured, { modelName: { $in: [/^test cpu$/i] } });
    });
});

describe('component specification updates', () => {
    it('rejects a category-only change with incompatible existing specs before writing', async () => {
        let writes = 0;
        Object.assign(Component, {
            findById: () => ({ select: () => ({ lean: async () => ({
                type: 'Motherboard', specs: { memoryType: 'DDR2' },
            }) }) }),
            findByIdAndUpdate: async () => { writes++; return null; },
        });
        await assert.rejects(components.updateById('synthetic', { type: 'RAM' }), BadRequestError);
        assert.equal(writes, 0);
    });

    it('accepts a category-only change when existing specs satisfy the new category', async () => {
        const document = Component.hydrate({
            type: 'RAM', brand: 'Test', modelName: 'Test', specs: { memoryType: 'DDR5' },
        });
        let writes = 0;
        Object.assign(Component, {
            findById: () => ({ select: () => ({ lean: async () => ({
                type: 'Motherboard', specs: { memoryType: 'DDR5' },
            }) }) }),
            findByIdAndUpdate: async () => { writes++; return document; },
        });
        const updated = await components.updateById('synthetic', { type: 'RAM' });
        assert.equal(updated?.type, 'RAM');
        assert.equal(writes, 1);
    });

    it('rejects coercible spec strings using the existing category before writing', async () => {
        let writes = 0;
        Object.assign(Component, {
            findById: () => ({ select: () => ({ lean: async () => ({
                type: 'RAM', specs: { capacityGb: 16 },
            }) }) }),
            findByIdAndUpdate: async () => { writes++; return null; },
        });
        await assert.rejects(components.updateById('synthetic', {
            specs: { capacityGb: '16' },
        }), BadRequestError);
        assert.equal(writes, 0);
    });
});
