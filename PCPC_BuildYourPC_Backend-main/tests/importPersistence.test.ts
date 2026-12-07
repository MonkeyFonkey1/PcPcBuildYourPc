import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import mongoose, { Document } from 'mongoose';
import ImportCandidateModel, { IImportCandidate } from '../src/models/importCandidate';
import ComponentModel from '../src/models/component';
import RetailerOfferModel from '../src/models/retailerOffer';
import { stageCandidate } from '../src/repositories/importCandidateRepository';
import { approveCandidate, publishCandidate, stageCandidates } from '../src/services/importService';

// Live persistence/index verification for the Chapter 5 staging model.
//
// Runs against a DISPOSABLE database (pcpc_import_test), never the owner's
// data. When no MongoDB is reachable the tests skip with an explanation, so
// normal verification without infrastructure still passes. Chapter 4
// deferred live index verification; this exercises it.

const DISPOSABLE_URI = process.env.PCPC_TEST_MONGO_URI ?? 'mongodb://127.0.0.1:27017/pcpc_import_test';

// Drop-guard: this test may only ever destroy data in a database whose name
// is explicitly a test database. Anything else aborts before connecting.
const DATABASE_NAME = new URL(DISPOSABLE_URI).pathname.replace(/^\//, '');
if (!/^pcpc_(import_)?test/.test(DATABASE_NAME)) {
    throw new Error(
        `PCPC_TEST_MONGO_URI must point at a pcpc_test*/pcpc_import_test* database; refusing to use "${DATABASE_NAME}"`
    );
}

let mongoAvailable = false;
let connectionError: string | undefined;

before(async () => {
    try {
        mongoose.set('autoIndex', false);
        await mongoose.connect(DISPOSABLE_URI, { serverSelectionTimeoutMS: 2000 });
        if (mongoose.connection.name !== DATABASE_NAME) {
            throw new Error(`connected to "${mongoose.connection.name}" instead of "${DATABASE_NAME}"`);
        }
        mongoAvailable = true;
        // Disposable database (name verified above): a clean slate per run is
        // safe and expected.
        await Promise.all([
            ImportCandidateModel.collection.drop().catch(() => undefined),
            ComponentModel.collection.drop().catch(() => undefined),
            RetailerOfferModel.collection.drop().catch(() => undefined),
        ]);
        await Promise.all([
            ImportCandidateModel.syncIndexes(),
            ComponentModel.syncIndexes(),
            RetailerOfferModel.syncIndexes(),
        ]);
    } catch (error) {
        connectionError = error instanceof Error ? error.message : String(error);
    }
});

after(async () => {
    if (mongoose.connection.readyState === 1) {
        await mongoose.disconnect();
    }
});

function candidateInput(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        sourceType: 'icecat',
        sourceProductId: 'MPN-1',
        collectedAt: new Date(),
        componentPayload: { type: 'CPU', brand: 'AMD', modelName: 'Ryzen 5 7600', mpn: '100-100000923', specs: { socket: 'AM5', cores: 6 } },
        validation: { ok: true, issues: [] },
        matching: { status: 'unmatched', matchedComponentIds: [], reasons: ['test'] },
        ...overrides,
    };
}

describe('import persistence (disposable database)', () => {
    it('connects to the disposable database', (t) => {
        if (!mongoAvailable) {
            t.skip(`MongoDB unavailable for persistence checks: ${connectionError}`);
            return;
        }
        assert.equal(mongoose.connection.readyState, 1);
    });

    it('stages idempotently and never resets an operator review', async (t) => {
        if (!mongoAvailable) { t.skip('MongoDB unavailable'); return; }

        const first = await stageCandidate(candidateInput() as never);
        assert.ok(first._id);

        const again = await stageCandidate(candidateInput() as never);
        assert.equal(String(again._id), String(first._id));
        assert.equal(again.review.state, 'pending');

        // The operator approves; a repeated import must keep that decision.
        await ImportCandidateModel.findByIdAndUpdate(first._id, {
            $set: { 'review.state': 'approved', 'review.reviewedBy': 'operator' },
        });
        const restaged = await stageCandidate(candidateInput() as never);
        assert.equal(restaged.review.state, 'approved');

        const count = await ImportCandidateModel.countDocuments({ sourceType: 'icecat', sourceProductId: 'MPN-1' });
        assert.equal(count, 1);
    });

    it('publishes the first sourced spec onto an existing component with empty specs', async (t) => {
        if (!mongoAvailable) { t.skip('MongoDB unavailable'); return; }

        const identity = { type: 'RAM' as const, brand: 'Example', modelName: 'Legacy RAM', mpn: 'PERSIST-EMPTY-SPECS' };
        const component = await ComponentModel.create({ ...identity, specs: {}, price: 119.5 });
        const { candidateIds: [candidateId] } = await stageCandidates([{
            sourceType: 'manufacturer',
            sourceProductId: identity.mpn,
            sourceUrl: 'https://example.com/ram',
            component: { ...identity, specs: { heightMm: 31.25 } },
        }]);
        await approveCandidate(candidateId, { operator: 'test', linkToComponentId: String(component._id) });
        const result = await publishCandidate(candidateId);
        const updated = await ComponentModel.findById(component._id).lean();

        assert.equal(result.outcome, 'merged-into-existing');
        assert.deepEqual(updated?.specs, { heightMm: 31.25 });
        assert.equal(updated?.price, 119.5);
        assert.equal(String(updated?.provenance?.specSources?.[0]?.importCandidateId), candidateId);
    });

    it('preserves the published evidence when a later import adds facts to the same part', async (t) => {
        if (!mongoAvailable) { t.skip('MongoDB unavailable'); return; }

        const identity = { type: 'RAM' as const, brand: 'Example', modelName: 'Revision RAM', mpn: 'PERSIST-SOURCE-REVISIONS' };
        const record = await ComponentModel.create({ ...identity, specs: {} });
        const stage = async (sourceUrl: string, specs: Record<string, unknown>) => {
            const { candidateIds: [id] } = await stageCandidates([{
                sourceType: 'csv', sourceProductId: identity.mpn, sourceUrl,
                component: { ...identity, specs },
            }]);
            return id;
        };
        const originalUrl = 'https://example.com/ram-format';
        const firstId = await stage(originalUrl, { moduleFormat: 'DIMM' });
        await approveCandidate(firstId, { operator: 'test', linkToComponentId: String(record._id) });
        assert.equal((await publishCandidate(firstId)).outcome, 'merged-into-existing');

        const newUrl = 'https://example.com/ram-dimensions';
        const secondId = await stage(newUrl, { heightMm: 33 });
        assert.notEqual(secondId, firstId);
        assert.equal(await stage(newUrl, { heightMm: 33 }), secondId);
        assert.equal((await ImportCandidateModel.findById(secondId).lean())?.review.state, 'pending');
        await approveCandidate(secondId, { operator: 'test', linkToComponentId: String(record._id) });
        assert.equal((await publishCandidate(secondId)).outcome, 'merged-into-existing');

        const first = await ImportCandidateModel.findById(firstId).lean();
        const updated = await ComponentModel.findById(record._id).lean();
        assert.equal(first?.sourceUrl, originalUrl);
        assert.deepEqual(first?.componentPayload?.specs, { moduleFormat: 'DIMM' });
        assert.equal(first?.review.state, 'published');
        assert.deepEqual(updated?.provenance?.specSources?.map(source => [source.field, String(source.importCandidateId)]), [
            ['moduleFormat', firstId],
            ['heightMm', secondId],
        ]);
    });

    it('enforces the unique (sourceType, sourceProductId) partial index', async (t) => {
        if (!mongoAvailable) { t.skip('MongoDB unavailable'); return; }

        await ImportCandidateModel.create(candidateInput({ sourceProductId: 'UNIQUE-1' }));
        await assert.rejects(
            ImportCandidateModel.create(candidateInput({ sourceProductId: 'UNIQUE-1' })),
            (error: unknown) => (error as { code?: number }).code === 11000
        );
    });

    it('rejects a second component with the same MPN through the existing unique index', async (t) => {
        if (!mongoAvailable) { t.skip('MongoDB unavailable'); return; }

        await ComponentModel.create({
            type: 'CPU', brand: 'AMD', modelName: 'Ryzen 5 7600', price: 0,
            mpn: 'PERSIST-MPN-1', specs: { socket: 'AM5' },
        });
        // Cross-brand products sharing an MPN are reported as conflicts by
        // matching; the database index is the final backstop, so a silent
        // merge is impossible.
        await assert.rejects(
            ComponentModel.create({
                type: 'CPU', brand: 'Gigabyte', modelName: 'Other product', price: 0,
                mpn: 'PERSIST-MPN-1', specs: {},
            }),
            (error: unknown) => (error as { code?: number }).code === 11000
        );
    });

    it('allows one component to hold several offers, but not two components on one retailer product', async (t) => {
        if (!mongoAvailable) { t.skip('MongoDB unavailable'); return; }

        const cpu = await ComponentModel.create({
            type: 'CPU', brand: 'AMD', modelName: 'Ryzen 5 7600X', price: 0,
            mpn: 'PERSIST-MPN-2', specs: { socket: 'AM5' },
        });
        const gpu = await ComponentModel.create({
            type: 'GPU', brand: 'ASUS', modelName: 'Dual RTX 4060', price: 0,
            mpn: 'PERSIST-MPN-3', specs: {},
        });
        await RetailerOfferModel.create({
            componentId: cpu._id, retailer: 'evomag', retailerProductId: 'product-1',
            url: 'https://www.evomag.ro/1', price: { amountBani: 123999, currency: 'RON' }, availability: 'in_stock',
        });
        await RetailerOfferModel.create({
            componentId: cpu._id, retailer: 'pcgarage', retailerProductId: 'product-9',
            url: 'https://www.pcgarage.ro/1', price: { amountBani: 121500, currency: 'RON' }, availability: 'in_stock',
        });
        const offersForCpu = await RetailerOfferModel.countDocuments({ componentId: cpu._id });
        assert.equal(offersForCpu, 2);

        // One retailer product page maps to exactly one component: a second
        // component claiming the same (retailer, retailerProductId) is a
        // matching error, and the database index is the backstop.
        await assert.rejects(
            RetailerOfferModel.create({
                componentId: gpu._id, retailer: 'evomag', retailerProductId: 'product-1',
                url: 'https://www.evomag.ro/2', price: { amountBani: 99900, currency: 'RON' }, availability: 'unknown',
            }),
            (error: unknown) => (error as { code?: number }).code === 11000
        );
    });

    it('revokes an approval when the staged payload changes, keeps it otherwise', async (t) => {
        if (!mongoAvailable) { t.skip('MongoDB unavailable'); return; }

        const original = await stageCandidate(candidateInput({ sourceProductId: 'REVISION-1' }) as never);
        await ImportCandidateModel.findByIdAndUpdate(original._id, {
            $set: { 'review.state': 'approved', 'review.reviewedBy': 'operator' },
        });

        // Re-staging with identical payload content: approval survives.
        const sameContent = await stageCandidate(candidateInput({ sourceProductId: 'REVISION-1' }) as never);
        assert.equal(sameContent.review.state, 'approved');

        // Re-staging with changed payload content: the approval is revoked.
        const changed = await stageCandidate(candidateInput({
            sourceProductId: 'REVISION-1',
            componentPayload: { type: 'CPU', brand: 'AMD', modelName: 'Ryzen 5 7600', mpn: '100-100000923', specs: { socket: 'AM5', cores: 8 } },
        }) as never);
        assert.equal(changed.review.state, 'pending');
        assert.equal(changed.review.reviewedBy, undefined);
    });

    it('keeps failed-attempt collection outcomes without touching the stored price', async (t) => {
        if (!mongoAvailable) { t.skip('MongoDB unavailable'); return; }

        const cpu = await ComponentModel.create({
            type: 'PSU', brand: 'Corsair', modelName: 'CX650', price: 0,
            mpn: 'PERSIST-MPN-4', specs: { wattage: 650 },
        });
        const created = await RetailerOfferModel.create({
            componentId: cpu._id, retailer: 'evomag', retailerProductId: 'product-2',
            url: 'https://www.evomag.ro/3', price: { amountBani: 30000, currency: 'RON' }, availability: 'in_stock',
        });
        await RetailerOfferModel.findByIdAndUpdate(String(created._id), {
            $set: {
                'collectionState.lastAttemptAt': new Date(),
                'collectionState.lastOutcome': 'blocked',
            },
            $unset: { 'collectionState.lastOutcomeDetail': '' },
        });
        const after = await RetailerOfferModel.findById(created._id).lean() as (Document & { price: { amountBani: number }; collectionState: { lastOutcome?: string } }) | null;
        assert.equal(after?.price.amountBani, 30000);
        assert.equal(after?.collectionState.lastOutcome, 'blocked');
    });
});
