import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import * as componentRepository from '../src/repositories/componentRepository';
import * as importCandidateRepository from '../src/repositories/importCandidateRepository';
import * as offerRepository from '../src/repositories/retailerOfferRepository';
import * as cachedQueryRepository from '../src/repositories/cachedQueryRepository';
import {
    stageCandidates,
    approveCandidate,
    rejectCandidate,
    publishCandidate,
    resolveConflict,
} from '../src/services/importService';
import { ApplicationError } from '../src/errors/applicationErrors';
import { CandidateInput } from '../src/domain/catalog/importCandidate';

// Persistence is mocked at the repository boundary (Chapter 3 layering);
// these tests exercise the service workflows, not Mongoose.

const originalComponent = { ...componentRepository };
const originalCandidates = { ...importCandidateRepository };
const originalOffers = { ...offerRepository };
const originalCache = { ...cachedQueryRepository };

interface FakeCandidate {
    _id: string;
    sourceType: string;
    sourceProductId: string;
    sourceUrl?: string;
    collectedAt?: Date;
    componentPayload?: Record<string, unknown>;
    offerPayload?: Record<string, unknown>;
    validation: { ok: boolean; issues: string[] };
    matching: { status: string; matchedComponentIds: string[]; reasons: string[]; operatorLinked?: boolean };
    review: { state: string; reviewedBy?: string; reviewedAt?: Date; note?: string };
    publishedRefs?: { componentId?: string; offerId?: string };
    unresolvedConflicts?: { field: string; existingValue: unknown; importedValue: unknown }[];
    sourceEvidence?: Record<string, unknown>;
    saved: boolean;
    save(): Promise<this>;
    toObject(): Record<string, unknown>;
}

function fakeCandidate(partial: Partial<FakeCandidate>): FakeCandidate {
    const candidate: FakeCandidate = {
        _id: partial._id ?? 'candidate-1',
        sourceType: partial.sourceType ?? 'icecat',
        sourceProductId: partial.sourceProductId ?? 'MPN-1',
        validation: partial.validation ?? { ok: true, issues: [] },
        matching: partial.matching ?? { status: 'unmatched', matchedComponentIds: [], reasons: [] },
        review: partial.review ?? { state: 'pending' },
        componentPayload: partial.componentPayload,
        offerPayload: partial.offerPayload,
        collectedAt: partial.collectedAt,
        sourceEvidence: partial.sourceEvidence,
        publishedRefs: partial.publishedRefs,
        unresolvedConflicts: partial.unresolvedConflicts,
        saved: false,
        async save() { this.saved = true; return this; },
        toObject() { return { ...this }; },
    };
    return candidate;
}

const CPU_CANDIDATE: CandidateInput = {
    sourceType: 'icecat',
    sourceProductId: '100-100000923',
    component: { type: 'CPU', brand: 'AMD', modelName: 'Ryzen 5 7600', mpn: '100-100000923', specs: { socket: 'AM5', cores: 6 } },
};

afterEach(() => {
    Object.assign(componentRepository, originalComponent);
    Object.assign(importCandidateRepository, originalCandidates);
    Object.assign(offerRepository, originalOffers);
    Object.assign(cachedQueryRepository, originalCache);
});

function patchComponentRepo(overrides: Partial<typeof componentRepository>): void {
    Object.assign(componentRepository, overrides);
}
function patchCandidateRepo(overrides: Partial<typeof importCandidateRepository>): void {
    Object.assign(importCandidateRepository, overrides);
}
function patchOfferRepo(overrides: Partial<typeof offerRepository>): void {
    Object.assign(offerRepository, overrides);
}

describe('stageCandidates', () => {
    it('stages a valid candidate with its computed matching status', async () => {
        patchComponentRepo({ findAll: async () => [] });
        const stagedInputs: unknown[] = [];
        patchCandidateRepo({ stageCandidate: async (input: unknown) => { stagedInputs.push(input); return {
            validation: { ok: true, issues: [] }, matching: { status: 'unmatched', matchedComponentIds: [], reasons: [] },
            sourceProductId: '100-100000923', invalidSamples: [],
        } as never; } });

        const summary = await stageCandidates([CPU_CANDIDATE]);
        assert.equal(summary.staged, 1);
        assert.equal(summary.matchCounts.unmatched, 1);
        assert.equal(stagedInputs.length, 1);
    });

    it('counts invalid candidates and never publishes them', async () => {
        patchComponentRepo({ findAll: async () => [] });
        const stagedInputs: unknown[] = [];
        patchCandidateRepo({ stageCandidate: async (input: unknown) => { stagedInputs.push(input); return {
            validation: { ok: false, issues: ['offer price invalid'] }, matching: { status: 'unmatched', matchedComponentIds: [], reasons: [] },
            sourceProductId: 'bad', invalidSamples: [],
        } as never; } });

        const summary = await stageCandidates([{
            sourceType: 'evomag',
            sourceProductId: 'p1',
            offer: { retailer: 'evomag', retailerProductId: 'p1', url: 'https://www.evomag.ro/p1', price: 'abc', currency: 'RON', availability: 'in_stock' } as never,
        }]);
        assert.equal(summary.staged, 0);
        assert.equal(summary.invalid, 1);
        assert.equal((stagedInputs[0] as { validation: { ok: boolean } }).validation.ok, false);
    });
});

describe('approveCandidate / rejectCandidate', () => {
    it('refuses to approve a candidate that failed validation', async () => {
        patchCandidateRepo({ findByIdTyped: async () => fakeCandidate({
            validation: { ok: false, issues: ['broken'] },
        }) as never });
        await assert.rejects(
            approveCandidate('candidate-1', { operator: 'op' }),
            (error: unknown) => error instanceof ApplicationError && /failed validation/.test(error.message)
        );
    });

    it('approves a valid candidate and records the review', async () => {
        const candidate = fakeCandidate({});
        patchCandidateRepo({ findByIdTyped: async () => candidate as never });
        const approved = await approveCandidate('candidate-1', { operator: 'op', note: 'looks right' });
        assert.equal(approved.review.state, 'approved');
        assert.equal(approved.review.reviewedBy, 'op');
        assert.equal(candidate.saved, true);
    });

    it('rejects a linked target that does not exist', async () => {
        const candidate = fakeCandidate({});
        patchCandidateRepo({ findByIdTyped: async () => candidate as never });
        patchComponentRepo({ findById: async () => null });
        await assert.rejects(
            approveCandidate('candidate-1', { operator: 'op', linkToComponentId: 'nope' }),
            /linkToComponentId does not exist/
        );
        assert.equal(candidate.review.state, 'pending');
    });

    it('rejects a candidate with a reason', async () => {
        const candidate = fakeCandidate({});
        patchCandidateRepo({ findByIdTyped: async () => candidate as never });
        const rejected = await rejectCandidate('candidate-1', { operator: 'op', note: 'wrong variant' });
        assert.equal(rejected.review.state, 'rejected');
        assert.equal(rejected.review.note, 'wrong variant');
    });
});

describe('publishCandidate', () => {
    it('publishes an unmatched candidate as a new component and offer, and invalidates caches', async () => {
        const candidate = fakeCandidate({
            review: { state: 'approved' },
            componentPayload: { type: 'CPU', brand: 'AMD', modelName: 'Ryzen 5 7600', mpn: '100-100000923', specs: { socket: 'AM5', cores: 6 } },
            offerPayload: { retailer: 'evomag', retailerProductId: 'p1', url: 'https://www.evomag.ro/p1', priceBani: 123999, availability: 'in_stock' },
            sourceEvidence: { demoAccount: true },
        });
        patchCandidateRepo({ findByIdTyped: async () => candidate as never });
        const captured: { component?: Record<string, unknown>; offer?: Record<string, unknown> } = {};
        patchComponentRepo({ findAll: async () => [], create: async (data) => {
            captured.component = data as Record<string, unknown>;
            return { ...data, _id: 'component-new' } as never;
        } });
        patchOfferRepo({ findByRetailerProduct: async () => null, createOffer: async (data) => {
            captured.offer = data as Record<string, unknown>;
            return { ...data, _id: 'offer-new' } as never;
        } });
        let cacheInvalidations = 0;
        Object.assign(cachedQueryRepository, { invalidateByTypes: async () => { cacheInvalidations += 1; } });

        const result = await publishCandidate('candidate-1');
        assert.equal(result.outcome, 'published-new-component');
        assert.equal(result.componentId, 'component-new');
        assert.equal(result.offerId, 'offer-new');
        assert.equal(candidate.review.state, 'published');
        assert.equal(cacheInvalidations, 1);
        // Real RON offer price is mirrored into the legacy price field.
        assert.equal(captured.component?.price, 1239.99);
        const provenance = captured.component?.provenance as { reviewStatus: string; sourceName: string };
        assert.equal(provenance.reviewStatus, 'unverified');
        // Demo-sourced facts stay identifiable.
        assert.match(provenance.sourceName, /demo/i);
        assert.equal((captured.offer?.price as { amountBani: number } | undefined)?.amountBani, 123999);
    });

    it('merges into an existing component without overwriting a corrected field', async () => {
        const candidate = fakeCandidate({
            review: { state: 'approved' },
            matching: { status: 'matched', matchedComponentIds: ['c1'], reasons: ['exact brand+MPN'] },
            componentPayload: { type: 'CPU', brand: 'AMD', modelName: 'Ryzen 5 7600', mpn: '100-100000923', specs: { socket: 'AM5', cores: 12, threads: 12 } },
        });
        patchCandidateRepo({ findByIdTyped: async () => candidate as never });
        let updateArgs: Record<string, unknown> | null = null;
        patchComponentRepo({
            findById: async () => ({
                _id: 'c1', type: 'CPU', modelName: 'Ryzen 5 7600', brand: 'AMD', price: 0,
                specs: { socket: 'AM5', cores: 6 },
                provenance: { sourceType: 'chatgpt', reviewStatus: 'unverified', corrections: [{ field: 'cores', originalValue: 12, correctedValue: 6 }] },
            } as never),
            updateById: async (_id: string, updates: Record<string, unknown>) => { updateArgs = updates; return { _id: 'c1' } as never; },
        });
        let cacheInvalidations = 0;
        Object.assign(cachedQueryRepository, { invalidateByTypes: async () => { cacheInvalidations += 1; } });

        const result = await publishCandidate('candidate-1');
        assert.equal(result.outcome, 'merged-into-existing');
        // The approved correction survives the import: cores stays 6.
        const specs = (updateArgs as { specs?: { cores: number } } | null)?.specs;
        assert.equal(specs?.cores, 6);
        // Legacy AI provenance is never replaced by the import stamp.
        const provenance = (updateArgs as { provenance?: { sourceType: string } } | null)?.provenance;
        assert.equal(provenance?.sourceType, 'chatgpt');
        assert.deepEqual((provenance as { specSources?: unknown })?.specSources, [
            { field: 'threads', importCandidateId: 'candidate-1' },
        ]);
        assert.equal(cacheInvalidations, 1);
        assert.equal(result.conflicts?.length, 0);
        assert.equal(candidate.review.state, 'published');
    });

    it('keeps the candidate approved when publication fails, so it can be retried', async () => {
        const candidate = fakeCandidate({
            review: { state: 'approved' },
            componentPayload: { type: 'CPU', brand: 'AMD', modelName: 'Ryzen 5 7600', mpn: 'MPN-1', specs: {} },
            matching: { status: 'matched', matchedComponentIds: ['gone'], reasons: [] },
        });
        patchCandidateRepo({ findByIdTyped: async () => candidate as never });
        patchComponentRepo({ findById: async () => null });
        Object.assign(cachedQueryRepository, { invalidateByTypes: async () => undefined });

        const result = await publishCandidate('candidate-1');
        assert.equal(result.outcome, 'failed');
        assert.match(result.error ?? '', /no longer exists/);
        assert.equal(candidate.review.state, 'approved');
    });

    it('is idempotent: republishing an existing offer refreshes it instead of duplicating', async () => {
        const candidate = fakeCandidate({
            review: { state: 'published' },
            matching: { status: 'matched', matchedComponentIds: ['c1'], reasons: [] },
            componentPayload: { type: 'CPU', brand: 'AMD', modelName: 'Ryzen 5 7600', mpn: 'MPN-1', specs: {} },
            offerPayload: { retailer: 'evomag', retailerProductId: 'p1', url: 'https://www.evomag.ro/p1', priceBani: 150000, availability: 'in_stock' },
        });
        patchCandidateRepo({ findByIdTyped: async () => candidate as never });
        patchComponentRepo({
            findById: async () => ({ _id: 'c1', type: 'CPU', modelName: 'Ryzen 5 7600', price: 1500, specs: {}, provenance: undefined } as never),
            updateById: async () => ({ _id: 'c1' } as never),
        });
        let createOfferCalls = 0;
        let successfulChecks = 0;
        patchOfferRepo({
            findByRetailerProduct: async () => ({ _id: 'offer-1', componentId: 'c1' } as never),
            createOffer: async () => { createOfferCalls += 1; return { _id: 'x' } as never; },
            recordSuccessfulCheck: async () => { successfulChecks += 1; return null; },
        });
        Object.assign(cachedQueryRepository, { invalidateByTypes: async () => undefined });

        const result = await publishCandidate('candidate-1');
        assert.equal(result.outcome, 'merged-into-existing');
        assert.equal(result.offerId, 'offer-1');
        assert.equal(createOfferCalls, 0);
        assert.equal(successfulChecks, 1);
    });

    it('refuses to publish a rejected candidate', async () => {
        patchCandidateRepo({ findByIdTyped: async () => fakeCandidate({ review: { state: 'rejected' } }) as never });
        await assert.rejects(publishCandidate('candidate-1'), /rejected and cannot be published/);
    });

    it('refuses to publish a pending candidate', async () => {
        patchCandidateRepo({ findByIdTyped: async () => fakeCandidate({ review: { state: 'pending' } }) as never });
        await assert.rejects(publishCandidate('candidate-1'), /must be approved/);
    });

    it('refuses to publish a candidate whose payload became invalid after approval', async () => {
        patchCandidateRepo({ findByIdTyped: async () => fakeCandidate({
            review: { state: 'approved' },
            validation: { ok: false, issues: ['component.specs.capacityGb must be a positive number'] },
        }) as never });
        await assert.rejects(publishCandidate('candidate-1'), /invalid and cannot be published/);
    });

    it('refuses to merge a suggested, ambiguous or conflicting match without an operator link', async () => {
        for (const status of ['suggested', 'ambiguous', 'conflict']) {
            patchCandidateRepo({ findByIdTyped: async () => fakeCandidate({
                review: { state: 'approved' },
                matching: { status, matchedComponentIds: ['c1'], reasons: [] },
                componentPayload: { type: 'CPU', brand: 'AMD', modelName: 'Ryzen 5 7600', mpn: 'MPN-1', specs: {} },
            }) as never });
            patchComponentRepo({
                findById: async () => ({ _id: 'c1', type: 'CPU', modelName: 'Ryzen 5 7600', price: 0, specs: {} } as never),
                updateById: async () => ({ _id: 'c1' } as never),
            });
            Object.assign(cachedQueryRepository, { invalidateByTypes: async () => undefined });

            const result = await publishCandidate('candidate-1');
            assert.equal(result.outcome, 'failed', status);
            assert.match(result.error ?? '', /--link-to/, status);
        }
    });

    it('publishes an operator-linked suggestion into the linked component', async () => {
        patchCandidateRepo({ findByIdTyped: async () => fakeCandidate({
            review: { state: 'approved' },
            matching: { status: 'matched', matchedComponentIds: ['c1'], reasons: [], operatorLinked: true },
            componentPayload: { type: 'CPU', brand: 'AMD', modelName: 'Ryzen 5 7600', mpn: 'MPN-1', specs: {} },
        }) as never });
        let updated = false;
        patchComponentRepo({
            findById: async () => ({ _id: 'c1', type: 'CPU', modelName: 'Ryzen 5 7600', price: 0, specs: {} } as never),
            updateById: async () => { updated = true; return { _id: 'c1' } as never; },
        });
        Object.assign(cachedQueryRepository, { invalidateByTypes: async () => undefined });

        const result = await publishCandidate('candidate-1');
        assert.equal(result.outcome, 'merged-into-existing');
        assert.equal(updated, true);
    });

    it('is idempotent for new components: a second publication merges via publishedRefs instead of duplicating', async () => {
        let createCalls = 0;
        patchCandidateRepo({ findByIdTyped: async () => fakeCandidate({
            review: { state: 'approved' },
            componentPayload: { type: 'CPU', brand: 'AMD', modelName: 'Ryzen 5 7600', mpn: 'MPN-1', specs: {} },
            publishedRefs: { componentId: 'component-first' },
        }) as never });
        patchComponentRepo({
            findById: async () => ({ _id: 'component-first', type: 'CPU', modelName: 'Ryzen 5 7600', price: 0, specs: {} } as never),
            updateById: async () => ({ _id: 'component-first' } as never),
            create: async () => { createCalls += 1; return { _id: 'duplicate' } as never; },
        });
        Object.assign(cachedQueryRepository, { invalidateByTypes: async () => undefined });

        const result = await publishCandidate('candidate-1');
        assert.equal(result.outcome, 'merged-into-existing');
        assert.equal(result.componentId, 'component-first');
        assert.equal(createCalls, 0);
    });

    it('reports an offer-write failure as failed while keeping the created component for retry', async () => {
        const candidate = fakeCandidate({
            review: { state: 'approved' },
            componentPayload: { type: 'CPU', brand: 'AMD', modelName: 'Ryzen 5 7600', mpn: 'MPN-1', specs: {} },
            offerPayload: { retailer: 'evomag', retailerProductId: 'p1', url: 'https://www.evomag.ro/p1', priceBani: 100000, availability: 'in_stock' },
        });
        patchCandidateRepo({ findByIdTyped: async () => candidate as never });
        patchComponentRepo({
            findById: async () => null,
            create: async (data) => ({ ...data, _id: 'component-new' } as never),
        });
        patchOfferRepo({
            findByRetailerProduct: async () => ({ _id: 'offer-elsewhere', componentId: 'OTHER' } as never),
        });
        Object.assign(cachedQueryRepository, { invalidateByTypes: async () => undefined });

        const first = await publishCandidate('candidate-1');
        // The offer exists for another component: the write cannot proceed.
        assert.equal(first.outcome, 'failed');
        assert.match(first.error ?? '', /different component/);
        // Partial progress is durably anchored for a safe retry.
        assert.equal(candidate.publishedRefs?.componentId, 'component-new');

        // Retry: the candidate now merges into the recorded component.
        patchComponentRepo({
            findById: async () => ({ _id: 'component-new', type: 'CPU', modelName: 'Ryzen 5 7600', price: 0, specs: {} } as never),
            updateById: async () => ({ _id: 'component-new' } as never),
            create: async () => { throw new Error('must not create twice'); },
        });
        patchOfferRepo({
            findByRetailerProduct: async () => null,
            createOffer: async () => ({ _id: 'offer-new' } as never),
        });
        const retry = await publishCandidate('candidate-1');
        assert.equal(retry.outcome, 'merged-into-existing');
        assert.equal(retry.componentId, 'component-new');
    });

    it('keeps a conflicting publication approved and unresolved instead of publishing', async () => {
        const candidate = fakeCandidate({
            review: { state: 'approved' },
            matching: { status: 'matched', matchedComponentIds: ['c1'], reasons: [] },
            componentPayload: { type: 'CPU', brand: 'AMD', modelName: 'Ryzen 5 7600', mpn: 'MPN-1', specs: { socket: 'AM5', cores: 8 } },
        });
        patchCandidateRepo({ findByIdTyped: async () => candidate as never });
        patchComponentRepo({
            findById: async () => ({
                _id: 'c1', type: 'CPU', modelName: 'Ryzen 5 7600', brand: 'AMD', price: 0,
                specs: { socket: 'AM5', cores: 6 },
                provenance: { sourceType: 'icecat', reviewStatus: 'unverified', corrections: [] },
            } as never),
            updateById: async () => ({ _id: 'c1' } as never),
        });
        Object.assign(cachedQueryRepository, { invalidateByTypes: async () => undefined });

        const result = await publishCandidate('candidate-1');
        assert.equal(result.outcome, 'merged-with-conflicts');
        assert.deepEqual(result.conflicts, [{ field: 'cores', existingValue: 6, importedValue: 8 }]);
        // The specs keep the existing value; the candidate is NOT published.
        assert.equal(candidate.review.state, 'approved');
        assert.equal(candidate.publishedRefs?.componentId, 'c1');
        assert.deepEqual(
            (candidate.unresolvedConflicts as unknown as { field: string }[]).map(item => item.field),
            ['cores']
        );
    });

    it('resolves a conflict: keep publishes, import applies a reviewed correction', async () => {
        const candidate = fakeCandidate({
            review: { state: 'approved' },
            matching: { status: 'matched', matchedComponentIds: ['c1'], reasons: [] },
            componentPayload: { type: 'CPU', brand: 'AMD', modelName: 'Ryzen 5 7600', mpn: 'MPN-1', specs: { cores: 8 } },
            publishedRefs: { componentId: 'c1' },
        });
        candidate.unresolvedConflicts = [{ field: 'cores', existingValue: 6, importedValue: 8 }] as never;
        patchCandidateRepo({ findByIdTyped: async () => candidate as never });

        // 'keep': existing value wins, conflict is dropped, candidate publishes.
        const keep = await resolveConflict('candidate-1', 'cores', 'keep', 'operator');
        assert.equal(keep.review.state, 'published');
        assert.equal((keep.unresolvedConflicts as unknown[]).length, 0);

        // 'import': the imported value is applied with a reviewed correction.
        const candidate2 = fakeCandidate({
            review: { state: 'approved' },
            publishedRefs: { componentId: 'c1' },
        });
        candidate2.unresolvedConflicts = [{ field: 'cores', existingValue: 6, importedValue: 8 }] as never;
        patchCandidateRepo({ findByIdTyped: async () => candidate2 as never });
        let updateArgs: Record<string, unknown> | null = null;
        patchComponentRepo({
            findById: async () => ({
                _id: 'c1', type: 'CPU', modelName: 'Ryzen 5 7600', price: 0,
                specs: { cores: 6 },
                provenance: { sourceType: 'icecat', reviewStatus: 'unverified', corrections: [] },
            } as never),
            updateById: async (_id: string, updates: Record<string, unknown>) => { updateArgs = updates; return { _id: 'c1' } as never; },
        });
        Object.assign(cachedQueryRepository, { invalidateByTypes: async () => undefined });

        const applied = await resolveConflict('candidate-2', 'cores', 'import', 'operator');
        assert.equal(applied.review.state, 'published');
        const specs = (updateArgs as { specs?: { cores: number } } | null)?.specs;
        assert.equal(specs?.cores, 8);
        const corrections = (updateArgs as { provenance?: { corrections?: { field: string; correctedValue: number }[] } } | null)?.provenance?.corrections ?? [];
        assert.equal(corrections[0]?.field, 'cores');
        assert.equal(corrections[0]?.correctedValue, 8);
        const sources = (updateArgs as { provenance?: { specSources?: unknown } } | null)?.provenance?.specSources;
        assert.deepEqual(sources, [{ field: 'cores', importCandidateId: 'candidate-2' }]);
    });

    it('returns the exact batch candidate ids from staging', async () => {
        patchComponentRepo({ findAll: async () => [] });
        const stagedIds: string[] = [];
        patchCandidateRepo({ stageCandidate: async (input: unknown) => {
            const id = `staged-${stagedIds.length}`;
            stagedIds.push(id);
            return { _id: id, validation: { ok: true, issues: [] }, matching: { status: 'unmatched', matchedComponentIds: [], reasons: [] }, sourceProductId: (input as { sourceProductId: string }).sourceProductId } as never;
        } });

        const summary = await stageCandidates([CPU_CANDIDATE, { ...CPU_CANDIDATE, sourceProductId: 'MPN-2' }]);
        assert.equal(summary.candidateIds.length, 2);
        assert.deepEqual(summary.candidateIds, ['staged-0', 'staged-1']);
    });
});
