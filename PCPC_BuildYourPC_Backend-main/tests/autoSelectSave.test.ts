import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { BadRequestError, CompatibilityIssuesError, NotFoundError } from '../src/errors/applicationErrors';
import { formatBani } from '../src/domain/catalog/money';
import { COMPLETE_PC_CATEGORIES } from '../src/services/autoSelectService';
import * as componentRepository from '../src/repositories/componentRepository';
import * as retailerOfferRepository from '../src/repositories/retailerOfferRepository';
import * as sessionBuildRepository from '../src/repositories/sessionBuildRepository';
import {
    SaveSelectedCandidateResult,
    saveSelectedCandidate,
} from '../src/services/sessionBuildsService';

// Saving the selected candidate (Chapter 8 stage 3, second workflow): strict
// revalidation against reloaded records, explicit price-change handling, and
// persistence through the existing session/build and snapshot contracts.
// Repositories are patched; no MongoDB, no network, fixed clock.

const savedExports = new WeakMap<Record<string, unknown>, Record<string, unknown>>();
function patch(moduleNamespace: Record<string, unknown>, name: string, value: unknown): void {
    let saved = savedExports.get(moduleNamespace);
    if (!saved) {
        saved = {};
        savedExports.set(moduleNamespace, saved);
    }
    if (!(name in saved)) saved[name] = moduleNamespace[name];
    (moduleNamespace as any)[name] = value;
}

afterEach(() => {
    for (const namespace of [componentRepository, retailerOfferRepository, sessionBuildRepository]) {
        const saved = savedExports.get(namespace as unknown as Record<string, unknown>);
        if (!saved) continue;
        for (const [name, value] of Object.entries(saved)) {
            (namespace as any)[name] = value;
        }
        savedExports.delete(namespace as unknown as Record<string, unknown>);
    }
});

const fixture = JSON.parse(
    readFileSync(join(__dirname, 'fixtures', 'stage1DemoBuild.json'), 'utf8'),
) as {
    verifiedAt: string;
    expectedGrandTotalBani: number;
    components: { _id: string; type: string; modelName: string; specs: Record<string, unknown> }[];
    offers: {
        _id: string;
        componentId: string;
        price: { amountBani: number; currency: string };
        availability: string;
        collectionState: { lastSuccessfulCheckAt: string; lastAttemptAt: string; lastOutcome: string };
    }[];
};

const NOW = new Date(new Date(fixture.verifiedAt).getTime() + 60_000);
const BUDGET_BANI = fixture.expectedGrandTotalBani;

function catalogueRecords() {
    return fixture.components.map(component => ({ ...component, price: 0, provenance: { sourceType: 'manufacturer', reviewStatus: 'reviewed' } }));
}

function offerRecords() {
    return fixture.offers.map(offer => ({
        ...offer,
        collectionState: {
            ...offer.collectionState,
            lastSuccessfulCheckAt: new Date(offer.collectionState.lastSuccessfulCheckAt),
            lastAttemptAt: new Date(offer.collectionState.lastAttemptAt),
        },
    }));
}

function selectedReferences() {
    return fixture.offers.map(offer => ({
        componentId: offer.componentId,
        offerId: offer._id,
        priceBani: offer.price.amountBani,
    }));
}

function patchRepositories(options: { catalogue?: unknown[]; offers?: unknown[]; existingBuilds?: unknown[] } = {}) {
    const componentById = new Map(
        (options.catalogue ?? catalogueRecords()).map((entry: any) => [entry._id, entry]),
    );
    const offerById = new Map(
        (options.offers ?? offerRecords()).map((entry: any) => [entry._id, entry]),
    );
    patch(componentRepository as any, 'findById', async (id: string) => componentById.get(id) ?? null);
    patch(retailerOfferRepository as any, 'findById', async (id: string) => offerById.get(id) ?? null);

    const written: any[][] = [];
    patch(sessionBuildRepository as any, 'findSession', async (sessionId: string) =>
        options.existingBuilds ? { sessionId, builds: options.existingBuilds } : null,
    );
    patch(sessionBuildRepository as any, 'appendSelectedBuild', async (sessionId: string, build: unknown) => {
        const builds = [...(options.existingBuilds ?? []), build];
        written.push(builds);
        return { sessionId, builds };
    });
    return written;
}

async function save(overrides: Record<string, unknown> = {}): Promise<SaveSelectedCandidateResult> {
    return saveSelectedCandidate({
        sessionId: 'selected-session', buildId: 'selected-build', createSession: true,
        budgetBani: BUDGET_BANI,
        components: selectedReferences(),
        ...overrides,
    }, { now: NOW });
}

const CPU_ID = '6b1171167c8b3f607c9cd66c';
const ALT_CPU_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const ALT_OFFER_ID = 'bbbbbbbbbbbbbbbbbbbbbbbb';

describe('saveSelectedCandidate', () => {
    it('saves when the selection includes the locked part from the signed requirements', async () => {
        const written = patchRepositories();
        const result = await save({
            requirements: { profile: 'gaming', priorities: ['price'], lockedComponentIds: [CPU_ID] },
        });
        assert.equal(result.status, 'saved');
        assert.equal(written.length, 1);
    });

    it('rejects a save whose selection swaps out a locked part', async () => {
        // A same-category substitute keeps the selection complete, so only the
        // lock check can refuse it.
        const cpu: any = fixture.components.find(component => component._id === CPU_ID);
        const cpuOffer: any = offerRecords().find(offer => offer.componentId === CPU_ID);
        patchRepositories({
            catalogue: [...catalogueRecords(), { ...cpu, _id: ALT_CPU_ID, price: 0, provenance: { sourceType: 'manufacturer', reviewStatus: 'reviewed' } }],
            offers: [...offerRecords(), { ...cpuOffer, _id: ALT_OFFER_ID, componentId: ALT_CPU_ID }],
        });
        const swapped = selectedReferences().map(reference =>
            reference.componentId === CPU_ID
                ? { componentId: ALT_CPU_ID, offerId: ALT_OFFER_ID, priceBani: reference.priceBani }
                : reference);
        await assert.rejects(
            () => save({ components: swapped, requirements: { lockedComponentIds: [CPU_ID] } }),
            (error: any) => {
                assert.ok(error instanceof BadRequestError);
                const reasons = (error.payload?.reasons ?? []) as string[];
                assert.ok(reasons.some(reason =>
                    reason.includes(`must include the locked part '${CPU_ID}'`)));
                return true;
            },
        );
    });

    it('saves the selected build with its exact offer ids and bani prices', async () => {
        const written = patchRepositories();
        const result = await save();

        assert.equal(result.status, 'saved');
        if (result.status !== 'saved') return;
        assert.equal(result.totalBani, fixture.expectedGrandTotalBani);
        assert.ok(result.sessionId);
        assert.ok(result.buildId);

        assert.equal(written.length, 1);
        assert.equal(written[0].length, 1);
        const build = written[0][0];
        assert.equal(build.status, 'saved');
        assert.equal(build.aiGenerated, false);
        assert.equal(build.totalPrice, Number(formatBani(fixture.expectedGrandTotalBani)));
        assert.deepEqual(
            build.components.map((part: any) => [part.offerId, part.price]),
            fixture.offers.map(offer => [offer._id, Number(formatBani(offer.price.amountBani))]),
        );

        const snapshot = build.snapshots[0];
        assert.equal(snapshot.partsTotal.amountBani, fixture.expectedGrandTotalBani);
        assert.equal(snapshot.partsTotal.currency, 'RON');
        assert.deepEqual(
            snapshot.components.map((part: any) => [part.componentId, part.offerId, part.price.amountBani]),
            fixture.offers.map(offer => [offer.componentId, offer._id, offer.price.amountBani]),
        );
    });

    it('appends to an existing session without touching prior builds', async () => {
        const priorBuild = { buildId: 'prior-1', components: [], totalPrice: 0 };
        const written = patchRepositories({ existingBuilds: [priorBuild] });
        const result = await save({ sessionId: 'session-1', createSession: false });

        assert.equal(result.status, 'saved');
        if (result.status !== 'saved') return;
        assert.equal(result.sessionId, 'session-1');
        assert.equal(written.length, 1);
        assert.equal(written[0].length, 2);
        assert.equal(written[0][0].buildId, 'prior-1');
        assert.equal(written[0][1].buildId, result.buildId);
    });

    it('returns an explicit price-change response and saves nothing before confirmation', async () => {
        // The offer gets cheaper, so the new total still fits the original
        // budget; a price change that breaks the budget is a rejection, not a
        // confirmable change.
        const written = patchRepositories({
            offers: offerRecords().map(offer =>
                offer._id === fixture.offers[0]._id
                    ? { ...offer, price: { ...offer.price, amountBani: offer.price.amountBani - 5_000 } }
                    : offer),
        });
        const result = await save();

        assert.equal(result.status, 'price-changed');
        if (result.status !== 'price-changed') return;
        assert.equal(result.changes.length, 1);
        assert.equal(result.changes[0].offerId, fixture.offers[0]._id);
        assert.equal(result.changes[0].expectedPriceBani, fixture.offers[0].price.amountBani);
        assert.equal(result.changes[0].currentPriceBani, fixture.offers[0].price.amountBani - 5_000);
        assert.equal(result.totalBani, fixture.expectedGrandTotalBani - 5_000);
        assert.equal(written.length, 0, 'no session or build writes before the user confirms');
    });

    it('saves after the user confirms the new total', async () => {
        const written = patchRepositories({
            offers: offerRecords().map(offer =>
                offer._id === fixture.offers[0]._id
                    ? { ...offer, price: { ...offer.price, amountBani: offer.price.amountBani - 5_000 } }
                    : offer),
        });
        const newTotal = fixture.expectedGrandTotalBani - 5_000;
        const components = selectedReferences();
        components[0].priceBani -= 5_000;
        const result = await save({ components });

        assert.equal(result.status, 'saved');
        if (result.status !== 'saved') return;
        assert.equal(result.totalBani, newTotal);
        assert.equal(written.length, 1);
        const snapshot = written[0][0].snapshots[0];
        assert.equal(snapshot.partsTotal.amountBani, newTotal);
    });

    it('asks again when prices change but the total stays the same', async () => {
        const offers = offerRecords();
        offers[0].price = { ...offers[0].price, amountBani: offers[0].price.amountBani + 1 };
        offers[1].price = { ...offers[1].price, amountBani: offers[1].price.amountBani - 1 };
        const written = patchRepositories({ offers });
        const result = await save();

        assert.equal(result.status, 'price-changed');
        if (result.status !== 'price-changed') return;
        assert.equal(result.totalBani, fixture.expectedGrandTotalBani);
        assert.equal(result.changes.length, 2);
        assert.equal(written.length, 0);
    });

    it('rejects malformed IDs before loading a component', async () => {
        patchRepositories();
        const components = selectedReferences();
        components[0].componentId = 'invalid-id';
        patch(componentRepository as any, 'findById', () => assert.fail('invalid ID reached the repository'));
        await assert.rejects(() => save({ components }), BadRequestError);
    });

    it('rejects a component archived after recommendation', async () => {
        const catalogue = catalogueRecords();
        const written = patchRepositories({
            catalogue: [{ ...catalogue[0], lifecycle: { status: 'archived' } }, ...catalogue.slice(1)],
        });
        await assert.rejects(() => save(), BadRequestError);
        assert.equal(written.length, 0);
    });

    it('rejects a stale offer with a 400 and leaves the session untouched', async () => {
        const stale = new Date(new Date(fixture.verifiedAt).getTime() - 49 * 3600000);
        const written = patchRepositories({
            offers: offerRecords().map(offer =>
                offer._id === fixture.offers[2]._id
                    ? {
                        ...offer,
                        collectionState: {
                            ...offer.collectionState,
                            lastSuccessfulCheckAt: stale,
                            lastAttemptAt: stale,
                            lastOutcome: 'success',
                        },
                    }
                    : offer),
        });
        await assert.rejects(
            () => save(),
            (error: any) => {
                assert.ok(error instanceof BadRequestError);
                assert.equal(error.statusCode, 400);
                assert.ok((error.payload as { reasons: string[] }).reasons
                    .some(reason => reason.includes('stale')));
                return true;
            },
        );
        assert.equal(written.length, 0, 'session and build history stay intact');
    });

    it('rejects an out-of-stock offer with a 400 and writes nothing', async () => {
        const written = patchRepositories({
            offers: offerRecords().map(offer =>
                offer._id === fixture.offers[4]._id ? { ...offer, availability: 'out_of_stock' } : offer),
        });
        await assert.rejects(() => save(), (error: any) => {
            assert.ok(error instanceof BadRequestError);
            assert.ok((error.payload as { reasons: string[] }).reasons
                .some(reason => reason.includes('not in stock')));
            return true;
        });
        assert.equal(written.length, 0);
    });

    it('rejects an offer that belongs to a different component', async () => {
        // Corrupted repository data: the CPU offer record points at the
        // motherboard component, so the ownership check must refuse it.
        const written = patchRepositories({
            offers: offerRecords().map(offer =>
                offer._id === fixture.offers[1]._id
                    ? { ...offer, componentId: fixture.offers[0].componentId }
                    : offer),
        });
        await assert.rejects(
            () => save(),
            (error: any) => {
                assert.ok(error instanceof BadRequestError);
                assert.ok((error.payload as { reasons: string[] }).reasons
                    .some(reason => reason.includes('does not belong to component')));
                return true;
            },
        );
        assert.equal(written.length, 0);
    });

    it('rejects references that no longer resolve on the server', async () => {
        const written = patchRepositories({ offers: offerRecords().slice(0, 8) });
        await assert.rejects(() => save(), (error: any) => {
            assert.ok(error instanceof BadRequestError);
            assert.ok((error.payload as { reasons: string[] }).reasons
                .some(reason => reason.includes('is not available')));
            return true;
        });
        assert.equal(written.length, 0);
    });

    it('rejects blocking unknowns under D14 and D18', async () => {
        const written = patchRepositories({
            catalogue: catalogueRecords().map(component =>
                component.type === 'CPU'
                    ? { ...component, specs: { ...component.specs, socket: undefined } }
                    : component),
        });
        await assert.rejects(() => save(), (error: any) => {
            assert.ok(error instanceof CompatibilityIssuesError);
            assert.equal(error.statusCode, 400);
            return true;
        });
        assert.equal(written.length, 0);
    });

    it('rejects an incomplete selection', async () => {
        const written = patchRepositories();
        await assert.rejects(
            () => save({ components: selectedReferences().slice(0, 8) }),
            (error: any) => {
                assert.ok(error instanceof BadRequestError);
                const reasons = (error.payload as { reasons: string[] }).reasons;
                assert.ok(reasons.some(reason => reason.includes("one component per required category")));
                return true;
            },
        );
        assert.equal(written.length, 0);
    });

    it('rejects a total that no longer fits the original budget', async () => {
        const written = patchRepositories();
        await assert.rejects(
            () => save({ budgetBani: fixture.expectedGrandTotalBani - 1 }),
            (error: any) => {
                assert.ok(error instanceof BadRequestError);
                assert.ok((error.payload as { reasons: string[] }).reasons
                    .some(reason => reason.includes('exceeds the original budget')));
                return true;
            },
        );
        assert.equal(written.length, 0);
    });

    it('rejects saving into a session that does not exist', async () => {
        patchRepositories();
        await assert.rejects(
            () => save({ sessionId: 'ghost-session', createSession: false }),
            (error: any) => {
                assert.ok(error instanceof NotFoundError);
                return true;
            },
        );
    });

    it('completeness covers exactly the server-owned complete-PC categories', () => {
        assert.deepEqual([...COMPLETE_PC_CATEGORIES].sort(), [
            'CPU', 'CPU Cooler', 'Case', 'Case Fan', 'GPU', 'Motherboard', 'PSU', 'RAM', 'Storage',
        ]);
    });
});
