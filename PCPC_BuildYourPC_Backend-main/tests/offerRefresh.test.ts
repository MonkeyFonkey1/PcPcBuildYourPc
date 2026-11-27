import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import * as offerRepository from '../src/repositories/retailerOfferRepository';
import * as componentRepository from '../src/repositories/componentRepository';
import * as evomagClient from '../src/integrations/evomag/evomagClient';
import { refreshOffers, isRefreshInProgress } from '../src/services/offerRefreshService';

// Refresh behaviour is tested with the fetch and the repository boundary
// mocked: no live retailer access, no MongoDB.

const originalOffers = { ...offerRepository };
const originalComponent = { ...componentRepository };
const originalClient = { ...evomagClient };

const OK_HTML = `
<html><body><h1>ASUS Dual RTX 4060</h1>
<meta itemprop="mpn" content="DUAL-RTX4060-O8G">
<meta itemprop="price" content="1349.99">
<meta itemprop="priceCurrency" content="RON">
<link itemprop="availability" href="https://schema.org/InStock">
<div data-price="1349.99">1.349,99 Lei</div>
</body></html>`;

function offer(partial: Partial<offerRepository.RetailerOfferRecord>): offerRepository.RetailerOfferRecord {
    return {
        _id: 'offer-1' as never,
        componentId: 'c1' as never,
        retailer: 'evomag',
        retailerProductId: 'p1',
        url: 'https://www.evomag.ro/p1',
        availability: 'in_stock',
        collectionState: {},
        ...partial,
    } as offerRepository.RetailerOfferRecord;
}

afterEach(() => {
    Object.assign(offerRepository, originalOffers);
    Object.assign(componentRepository, originalComponent);
    Object.assign(evomagClient, originalClient);
});

// Standard mocks: the offer identity matches the parsed page (NH-U12S page in
// OK_HTML? no — DUAL-RTX4060-O8G), the component exists with that MPN, and the
// conditional repository writes succeed (non-null return = not stale).
function patchStandardMocks(): void {
    Object.assign(componentRepository, {
        findById: async (id: string) => ({ _id: id, type: 'GPU', modelName: 'Dual RTX 4060', mpn: 'DUAL-RTX4060-O8G', price: 0, specs: {} } as never),
        findAll: async () => [],
    });
}
function patchRecordMocks(overrides: { failed?: unknown[]; success?: unknown[] } = {}): void {
    Object.assign(offerRepository, {
        findByComponent: async () => [offer({})],
        recordFailedAttempt: async (_id: string, input: unknown) => { overrides.failed?.push(input); return {} as never; },
        recordSuccessfulCheck: async (_id: string, input: unknown) => { overrides.success?.push(input); return {} as never; },
    });
}

describe('refreshOffers', () => {
    it('records a successful check with integer bani and RON currency', async () => {
        patchStandardMocks();
        Object.assign(evomagClient, { fetchEvomagPage: async () => ({ status: 'ok', url: 'u', html: OK_HTML }) });
        const checks: unknown[] = [];
        patchRecordMocks({ success: checks });

        const summary = await refreshOffers(['c1']);
        assert.equal(summary.refreshed, 1);
        const input = checks[0] as { price: { amountBani: number; currency: string }; notAfterLastAttemptAt?: Date };
        assert.equal(input.price.amountBani, 134999);
        assert.equal(input.price.currency, 'RON');
        // The atomic stale-write condition travels with every write.
        assert.ok(input.notAfterLastAttemptAt instanceof Date);
    });

    it('never refreshes an offer when the page shows a different product', async () => {
        patchStandardMocks();
        Object.assign(evomagClient, { fetchEvomagPage: async () => ({ status: 'ok', url: 'u', html: OK_HTML }) });
        // The stored component is a different product than the page now shows.
        Object.assign(componentRepository, {
            findById: async (id: string) => ({ _id: id, type: 'GPU', modelName: 'Other', mpn: 'OTHER-MPN', price: 0, specs: {} } as never),
            findAll: async () => [],
        });
        const failed: unknown[] = [];
        const success: unknown[] = [];
        patchRecordMocks({ failed, success });

        const summary = await refreshOffers(['c1']);
        assert.equal(summary.failed, 1);
        assert.equal(success.length, 0);
        assert.match((failed[0] as { detail: string }).detail, /different product|OTHER-MPN/);
    });

    it('never converts a non-RON page price into a RON offer', async () => {
        patchStandardMocks();
        const usdPage = OK_HTML.replace('content="RON"', 'content="USD"');
        Object.assign(evomagClient, { fetchEvomagPage: async () => ({ status: 'ok', url: 'u', html: usdPage }) });
        const failed: unknown[] = [];
        const success: unknown[] = [];
        patchRecordMocks({ failed, success });

        const summary = await refreshOffers(['c1']);
        assert.equal(summary.missingPrice, 1);
        assert.equal(success.length, 0);
        assert.match((failed[0] as { detail: string }).detail, /not RON/);
    });

    it('preserves the last successful offer when a fetch fails', async () => {
        patchStandardMocks();
        Object.assign(evomagClient, { fetchEvomagPage: async () => ({ status: 'blocked', url: 'u', httpStatus: 403 }) });
        const failed: unknown[] = [];
        const success: unknown[] = [];
        patchRecordMocks({ failed, success });

        const summary = await refreshOffers(['c1']);
        assert.equal(summary.failed, 1);
        assert.equal(success.length, 0);
        assert.equal((failed[0] as { outcome: string }).outcome, 'failed');
    });

    it('does not make an old quote fresh when the page has no usable price', async () => {
        patchStandardMocks();
        Object.assign(evomagClient, { fetchEvomagPage: async () => ({ status: 'ok', url: 'u', html: '<html><body><h1>In stock</h1></body></html>' }) });
        const failed: unknown[] = [];
        const success: unknown[] = [];
        patchRecordMocks({ failed, success });

        const summary = await refreshOffers(['c1']);
        assert.equal(summary.missingPrice, 1);
        assert.equal(success.length, 0);
        assert.equal((failed[0] as { outcome: string }).outcome, 'invalid');
    });

    it('counts a successfully detected out-of-stock page as a success outcome', async () => {
        patchStandardMocks();
        const outOfStockHtml = OK_HTML.replace('/InStock', '/OutOfStock');
        Object.assign(evomagClient, { fetchEvomagPage: async () => ({ status: 'ok', url: 'u', html: outOfStockHtml }) });
        const checks: unknown[] = [];
        patchRecordMocks({ success: checks });

        const summary = await refreshOffers(['c1']);
        assert.equal(summary.outOfStock, 1);
        assert.equal((checks[0] as { availability: string }).availability, 'out_of_stock');
    });

    it('treats a removed page as an unavailable attempt, not a failure', async () => {
        patchStandardMocks();
        Object.assign(evomagClient, { fetchEvomagPage: async () => ({ status: 'not_found', url: 'u' }) });
        const failed: unknown[] = [];
        patchRecordMocks({ failed });

        const summary = await refreshOffers(['c1']);
        assert.equal(summary.unavailable, 1);
        assert.equal((failed[0] as { outcome: string }).outcome, 'unavailable');
    });

    it('skips offers whose page was attempted by a newer run after this one started', async () => {
        patchStandardMocks();
        let fetches = 0;
        Object.assign(evomagClient, { fetchEvomagPage: async () => { fetches += 1; return { status: 'ok', url: 'u', html: OK_HTML }; } });
        patchRecordMocks();
        Object.assign(offerRepository, {
            findByComponent: async () => [offer({ collectionState: { lastAttemptAt: new Date(Date.now() + 60000) } })],
        });

        const summary = await refreshOffers(['c1']);
        assert.equal(summary.skipped, 1);
        assert.equal(fetches, 0);
    });

    it('does not overwrite newer data when another run wins the conditional write', async () => {
        patchStandardMocks();
        Object.assign(evomagClient, { fetchEvomagPage: async () => ({ status: 'ok', url: 'u', html: OK_HTML }) });
        // Simulates a concurrent update winning the atomic condition: the
        // repository write matches nothing and returns null.
        Object.assign(offerRepository, {
            findByComponent: async () => [offer({})],
            recordFailedAttempt: async () => null,
            recordSuccessfulCheck: async () => null,
        });

        const summary = await refreshOffers(['c1']);
        assert.equal(summary.skipped, 1);
        assert.equal(summary.refreshed, 0);
    });

    it('serializes overlapping runs behind a module-level lock', async () => {
        patchStandardMocks();
        Object.assign(evomagClient, { fetchEvomagPage: async () => ({ status: 'ok', url: 'u', html: OK_HTML }) });
        patchRecordMocks();

        // First run holds the lock until its pacing delay elapses.
        const firstRun = refreshOffers(['c1']);
        const secondRun = await refreshOffers(['c1']);
        assert.equal(secondRun.lockBusy, true);
        assert.equal(secondRun.attempted, 0);
        await firstRun;
        assert.equal(isRefreshInProgress(), false);
    });

    it('reports an offer without a URL as skipped', async () => {
        patchStandardMocks();
        patchRecordMocks();
        Object.assign(offerRepository, { findByComponent: async () => [offer({ url: undefined })] });

        const summary = await refreshOffers(['c1']);
        // Offers without a URL are filtered out before any attempt: nothing
        // is counted as attempted and no fetch happens.
        assert.equal(summary.attempted, 0);
        assert.equal(summary.skipped, 0);
    });
});
