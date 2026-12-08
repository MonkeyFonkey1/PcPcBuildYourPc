import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { BadRequestError } from '../src/errors/applicationErrors';
import * as componentRepository from '../src/repositories/componentRepository';
import * as retailerOfferRepository from '../src/repositories/retailerOfferRepository';
import * as sessionBuildRepository from '../src/repositories/sessionBuildRepository';
import { SwapPreviewResult, previewSwaps } from '../src/services/autoSelectService';

// Stage 4 prompt 3: preview of per-part alternatives for a quoted candidate.
// Pure read workflow — repositories are patched, nothing is written, fixed
// clock. The cheaper/expensive alternative GPUs and the AM4 CPU are added to
// the verified Stage 1 fixture; their specs are copied so compatibility is
// the only difference.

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
const GPU_ID = '6b1171167c8b3f607c9cd6d8';
const GPU_OFFER_ID = fixture.offers.find(offer => offer.componentId === GPU_ID)!._id;
const GPU_PRICE = fixture.offers.find(offer => offer.componentId === GPU_ID)!.price.amountBani;
const CPU_ID = '6b1171167c8b3f607c9cd66c';
const CHEAP_GPU_ID = 'cccccccccccccccccccccccc';
const CHEAP_GPU_OFFER_ID = 'dddddddddddddddddddddddd';
const CHEAP_GPU_PRICE = 650_000;
const EXPENSIVE_GPU_ID = 'eeeeeeeeeeeeeeeeeeeeeeee';
const EXPENSIVE_GPU_OFFER_ID = 'ffffffffffffffffffffffff';

function componentRecords() {
    return fixture.components.map(component => ({
        ...component, price: 0, provenance: { sourceType: 'manufacturer', reviewStatus: 'reviewed' },
    }));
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

// A second GPU that is 39 999 bani cheaper and a third that busts the budget,
// both with the fixture GPU's specs.
function withAltGpus(catalogue = componentRecords(), offers = offerRecords()) {
    const gpu: any = fixture.components.find(component => component._id === GPU_ID);
    const gpuOffer: any = offerRecords().find(offer => offer._id === GPU_OFFER_ID);
    return {
        catalogue: [
            ...catalogue,
            { ...gpu, _id: CHEAP_GPU_ID, modelName: 'Alt GPU cheap', price: 0, provenance: { sourceType: 'manufacturer', reviewStatus: 'reviewed' } },
            { ...gpu, _id: EXPENSIVE_GPU_ID, modelName: 'Alt GPU expensive', price: 0, provenance: { sourceType: 'manufacturer', reviewStatus: 'reviewed' } },
        ],
        offers: [
            ...offers,
            { ...gpuOffer, _id: CHEAP_GPU_OFFER_ID, componentId: CHEAP_GPU_ID, price: { amountBani: CHEAP_GPU_PRICE, currency: 'RON' }, availability: 'in_stock' },
            { ...gpuOffer, _id: EXPENSIVE_GPU_OFFER_ID, componentId: EXPENSIVE_GPU_ID, price: { amountBani: 700_000, currency: 'RON' }, availability: 'in_stock' },
        ],
    };
}

function quotedComponents() {
    return fixture.offers.map(offer => ({
        componentId: offer.componentId,
        offerId: offer._id,
        priceBani: offer.price.amountBani,
    }));
}

function reasonsOf(error: any): string[] {
    return (error?.payload?.reasons ?? []) as string[];
}

async function preview(category: string, overrides: Record<string, unknown> = {}): Promise<SwapPreviewResult> {
    return previewSwaps({
        sessionId: 'preview-session', buildId: 'preview-build', createSession: true,
        budgetBani: fixture.expectedGrandTotalBani,
        components: quotedComponents(),
        ...overrides,
    }, category as never, { now: NOW });
}

describe('previewSwaps', () => {
    it('returns a valid alternative with price, difference, new total and no writes', async () => {
        const { catalogue, offers } = withAltGpus();
        patch(componentRepository as any, 'findAll', async () => catalogue);
        patch(retailerOfferRepository as any, 'findAll', async () => offers);
        let writes = 0;
        patch(sessionBuildRepository as any, 'appendSelectedBuild', async () => { writes += 1; });

        const result = await preview('GPU');
        assert.equal(result.status, 'success');
        assert.equal(result.reference.componentId, GPU_ID);
        assert.equal(result.reference.currentPriceBani, GPU_PRICE);
        assert.equal(result.referencePriceChanged, undefined);
        assert.equal(result.alternatives.length, 1);

        const alternative = result.alternatives[0];
        assert.equal(alternative.componentId, CHEAP_GPU_ID);
        assert.equal(alternative.priceBani, CHEAP_GPU_PRICE);
        assert.equal(alternative.priceDifferenceBani, CHEAP_GPU_PRICE - GPU_PRICE);
        assert.equal(alternative.newTotalBani, fixture.expectedGrandTotalBani - GPU_PRICE + CHEAP_GPU_PRICE);
        // The projected references carry the alternative for the new quote
        // and keep every other part as quoted.
        assert.equal(alternative.components.length, 9);
        assert.ok(alternative.components.some(part => part.componentId === CHEAP_GPU_ID));
        assert.ok(alternative.components.some(part => part.componentId === CPU_ID));
        assert.equal(writes, 0);
    });

    it('lists incompatible alternatives with a reason and no quote fields', async () => {
        const gpu: any = fixture.components.find(component => component._id === GPU_ID);
        const cpu: any = fixture.components.find(component => component._id === CPU_ID);
        const { catalogue, offers } = withAltGpus();
        patch(componentRepository as any, 'findAll', async () => [
            ...catalogue,
            { ...cpu, _id: 'am4mmmmmmmmmmmmmmmmmmmm', modelName: 'AM4 CPU', specs: { ...cpu.specs, socket: 'AM4' }, price: 0, provenance: { sourceType: 'manufacturer', reviewStatus: 'reviewed' } },
        ]);
        patch(retailerOfferRepository as any, 'findAll', async () => [
            ...offers,
            { _id: 'am4offer00000000000000', componentId: 'am4mmmmmmmmmmmmmmmmmmmm', price: { amountBani: 100_000, currency: 'RON' }, availability: 'in_stock', collectionState: offers[0].collectionState },
        ]);
        void gpu;

        const result = await preview('CPU');
        assert.equal(result.alternatives.length, 0);
        const excluded = result.excluded.find(entry => entry.componentId === 'am4mmmmmmmmmmmmmmmmmmmm');
        assert.ok(excluded);
        assert.match(excluded!.reason, /incompatible projected build/);
        assert.equal((excluded as any).quote, undefined);
    });

    it('refuses to preview a locked part and preserves locks in other previews', async () => {
        const { catalogue, offers } = withAltGpus();
        patch(componentRepository as any, 'findAll', async () => catalogue);
        patch(retailerOfferRepository as any, 'findAll', async () => offers);

        await assert.rejects(
            () => preview('CPU', { requirements: { lockedComponentIds: [CPU_ID] } }),
            (error: any) => {
                assert.ok(error instanceof BadRequestError);
                assert.ok(reasonsOf(error)[0].includes('cannot be replaced'));
                return true;
            },
        );

        const result = await preview('GPU', { requirements: { lockedComponentIds: [CPU_ID] } });
        assert.equal(result.status, 'success');
        assert.ok(result.alternatives.every(alternative =>
            alternative.components.some(part => part.componentId === CPU_ID)));
    });

    it('rejects the preview explicitly when the reference offer is stale', async () => {
        const { catalogue } = withAltGpus();
        const stale = new Date(fixture.verifiedAt).getTime() - 49 * 3600000;
        patch(componentRepository as any, 'findAll', async () => catalogue);
        patch(retailerOfferRepository as any, 'findAll', async () => offerRecords().map(offer =>
            offer._id === GPU_OFFER_ID
                ? {
                    ...offer,
                    collectionState: {
                        lastSuccessfulCheckAt: new Date(stale),
                        lastAttemptAt: new Date(stale),
                        lastOutcome: 'success',
                    },
                }
                : offer));

        await assert.rejects(
            () => preview('GPU'),
            (error: any) => {
                assert.ok(error instanceof BadRequestError);
                assert.ok(reasonsOf(error)[0].includes('no longer eligible'));
                return true;
            },
        );
    });

    it('flags a changed reference price and computes differences against the current price', async () => {
        const { catalogue, offers } = withAltGpus();
        patch(componentRepository as any, 'findAll', async () => catalogue);
        patch(retailerOfferRepository as any, 'findAll', async () => offers.map(offer =>
            offer._id === GPU_OFFER_ID
                ? { ...offer, price: { ...offer.price, amountBani: GPU_PRICE + 5_000 } }
                : offer));

        const result = await preview('GPU');
        assert.equal(result.status, 'success');
        assert.deepEqual(result.referencePriceChanged, {
            expectedPriceBani: GPU_PRICE,
            currentPriceBani: GPU_PRICE + 5_000,
            message: result.referencePriceChanged!.message,
        });
        const alternative = result.alternatives.find(entry => entry.componentId === CHEAP_GPU_ID)!;
        assert.equal(alternative.priceDifferenceBani, CHEAP_GPU_PRICE - (GPU_PRICE + 5_000));
    });

    it('excludes an over-budget alternative with its reason', async () => {
        const { catalogue, offers } = withAltGpus();
        patch(componentRepository as any, 'findAll', async () => catalogue);
        patch(retailerOfferRepository as any, 'findAll', async () => offers);

        const result = await preview('GPU');
        const excluded = result.excluded.find(entry => entry.componentId === EXPENSIVE_GPU_ID);
        assert.ok(excluded);
        assert.match(excluded!.reason, /exceeds the original budget/);
        assert.ok(!result.alternatives.some(alternative => alternative.componentId === EXPENSIVE_GPU_ID));
    });

    it('excludes an alternative without any eligible offer', async () => {
        const { catalogue } = withAltGpus();
        patch(componentRepository as any, 'findAll', async () => catalogue);
        patch(retailerOfferRepository as any, 'findAll', async () => offerRecords().filter(offer =>
            offer.componentId !== CHEAP_GPU_ID));

        const result = await preview('GPU');
        const excluded = result.excluded.find(entry => entry.componentId === CHEAP_GPU_ID);
        assert.ok(excluded);
        assert.match(excluded!.reason, /no eligible offer/);
    });

    it('rejects categories outside the quoted build and malformed quotes', async () => {
        patch(componentRepository as any, 'findAll', async () => componentRecords());
        patch(retailerOfferRepository as any, 'findAll', async () => offerRecords());

        await assert.rejects(() => preview('Monitor'), (error: any) => {
            assert.ok(error instanceof BadRequestError);
            return true;
        });
        await assert.rejects(
            () => preview('GPU', { components: quotedComponents().slice(0, 8) }),
            (error: any) => {
                assert.ok(error instanceof BadRequestError);
                assert.ok(reasonsOf(error)[0].includes('one component per required category'));
                return true;
            },
        );
    });
});
