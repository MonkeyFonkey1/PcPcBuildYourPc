import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, afterEach, describe, it } from 'node:test';
import * as configEnv from '../src/config/env';
import { createApp } from '../src/app';
import * as componentRepository from '../src/repositories/componentRepository';
import * as retailerOfferRepository from '../src/repositories/retailerOfferRepository';
import * as sessionBuildRepository from '../src/repositories/sessionBuildRepository';

// End-to-end journey over the real Express app (Chapter 8 stage 3, prompt 3):
// enter a budget → get a ranked candidate → select it → save it → see the
// saved price snapshot. The recorded Stage 1 fixture stands in for the
// catalogue; repositories are patched against an in-memory session store and
// the freshness window is widened so the recorded check times stay usable
// without a live database, live offers or the wall clock.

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
    for (const namespace of [configEnv, componentRepository, retailerOfferRepository, sessionBuildRepository]) {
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

const createdServers: import('http').Server[] = [];
after(async () => {
    for (const server of createdServers) {
        await new Promise<void>(resolve => server.close(() => resolve()));
    }
});

interface SetupResult {
    baseUrl: string;
    catalogue: any[];
    offers: any[];
}

// Freshness window so wide that the recorded 2026-12-07 checks stay fresh
// under any test-time wall clock; the offer timestamps themselves remain the
// recorded evidence. Sessions persist in memory like the real repository.
async function setup(overrides: { catalogue?: any[]; offers?: any[] } = {}): Promise<SetupResult> {
    patch(configEnv as any, 'getConfig', () => ({ offerFreshnessHours: 24 * 365 }));

    const catalogue = overrides.catalogue
        ?? fixture.components.map(component => ({ ...component, price: 0, provenance: { sourceType: 'manufacturer', reviewStatus: 'reviewed' } }));
    const offers = overrides.offers ?? fixture.offers.map(offer => ({
        ...offer,
        collectionState: {
            ...offer.collectionState,
            lastSuccessfulCheckAt: new Date(offer.collectionState.lastSuccessfulCheckAt),
            lastAttemptAt: new Date(offer.collectionState.lastAttemptAt),
        },
    }));
    const componentById = new Map(catalogue.map((entry: any) => [entry._id, entry]));
    const offerById = new Map(offers.map((entry: any) => [entry._id, entry]));

    patch(componentRepository as any, 'findAll', async () => catalogue);
    patch(componentRepository as any, 'findById', async (id: string) => componentById.get(id) ?? null);
    patch(retailerOfferRepository as any, 'findAll', async () => offers);
    patch(retailerOfferRepository as any, 'findById', async (id: string) => offerById.get(id) ?? null);
    // The saved-price comparison reloads each component's offers.
    patch(retailerOfferRepository as any, 'findByComponent', async (componentId: string) =>
        offers.filter(offer => String(offer.componentId) === String(componentId)));

    const sessions = new Map<string, { sessionId: string; builds: any[] }>();
    patch(sessionBuildRepository as any, 'appendSelectedBuild', async (sessionId: string, build: any, createSession: boolean) => {
        const session = sessions.get(sessionId) ?? (createSession ? { sessionId, builds: [] } : undefined);
        if (!session) return null;
        sessions.set(sessionId, session);
        if (!session.builds.some(entry => entry.buildId === build.buildId)) session.builds.push(build);
        return JSON.parse(JSON.stringify(session));
    });
    patch(sessionBuildRepository as any, 'findSession', async (sessionId: string) =>
        sessions.has(sessionId) ? JSON.parse(JSON.stringify(sessions.get(sessionId))) : null);

    const app = createApp();
    const server = app.listen(0);
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    createdServers.push(server);
    return { baseUrl: `http://127.0.0.1:${address.port}`, catalogue, offers };
}

function post(baseUrl: string, path: string, body: unknown): Promise<{ status: number; body: any }> {
    return fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
    }).then(async response => ({ status: response.status, body: await response.json() }));
}

describe('automatic build journey (select → save → snapshot)', () => {
    it('serves the full journey over HTTP with the recorded fixture', async () => {
        const { baseUrl, offers } = await setup();

        // Enter a budget → ranked candidates with readable parts and reasons.
        const selection = await post(baseUrl, '/api/automatic-builds/select',
            { budgetBani: fixture.expectedGrandTotalBani });
        assert.equal(selection.status, 200);
        assert.equal(selection.body.status, 'success');
        assert.ok(selection.body.candidates.length >= 1);
        const candidate = selection.body.candidates[0];
        assert.equal(candidate.totalBani, fixture.expectedGrandTotalBani);
        assert.equal(candidate.components.length, 9);
        assert.ok(candidate.components.every((part: any) => part.modelName.length > 0 && part.offerId));
        assert.ok(candidate.rankingReasons[0].includes('Lowest parts total'));

        // One ban less → explicit no-feasible-build, not an error.
        const below = await post(baseUrl, '/api/automatic-builds/select',
            { budgetBani: fixture.expectedGrandTotalBani - 1 });
        assert.equal(below.status, 200);
        assert.equal(below.body.status, 'no-feasible-build');

        // The supplier lowers one price after selection. The original signed
        // quote leads to a confirmation response, and its replacement saves.
        offers[4].price = { ...offers[4].price, amountBani: offers[4].price.amountBani - 1_000 };
        const revisedTotal = fixture.expectedGrandTotalBani - 1_000;
        const priceChange = await post(baseUrl, '/api/automatic-builds/save', { quote: candidate.quote });
        assert.equal(priceChange.status, 200);
        assert.equal(priceChange.body.status, 'price-changed');
        assert.equal(priceChange.body.totalBani, revisedTotal);
        assert.equal(priceChange.body.changes[0].expectedPriceBani - priceChange.body.changes[0].currentPriceBani, 1_000);

        const confirmBody = { quote: priceChange.body.quote };
        const [saved, retry] = await Promise.all([
            post(baseUrl, '/api/automatic-builds/save', confirmBody),
            post(baseUrl, '/api/automatic-builds/save', confirmBody),
        ]);
        assert.equal(saved.status, 200);
        assert.equal(saved.body.status, 'saved');
        assert.equal(saved.body.totalBani, revisedTotal);
        assert.ok(saved.body.sessionId && saved.body.buildId);
        assert.deepEqual(retry, saved);

        // See the saved build and its price snapshot.
        const details = await fetch(
            `${baseUrl}/api/session-builds/${saved.body.sessionId}/builds/${saved.body.buildId}`);
        assert.equal(details.status, 200);
        const detailsBody = await details.json();
        assert.equal(detailsBody.status, 'saved');
        assert.equal(detailsBody.components.length, 9);

        const prices = await fetch(
            `${baseUrl}/api/session-builds/${saved.body.sessionId}/builds/${saved.body.buildId}/prices`);
        assert.equal(prices.status, 200);
        const report = await prices.json();
        assert.ok(report.snapshot);
        assert.equal(report.snapshot.partsTotal.amountBani, revisedTotal);
        assert.equal(report.snapshot.partsTotal.currency, 'RON');
        assert.equal(report.snapshot.components.length, 9);
        // The price-report contract exposes readable identity and exact saved
        // prices (type/modelName, no raw offer or component ids).
        assert.equal(new Set(report.snapshot.components.map((part: any) => part.modelName)).size, 9);
        assert.ok(report.snapshot.components.every((part: any) => part.savedPrice.currency === 'RON'));
        assert.ok(report.snapshot.components.every((part: any) => part.current.status === 'current'));
    });

    it('rejects saving when an offer becomes unavailable', async () => {
        const { baseUrl, offers } = await setup();
        const selection = await post(baseUrl, '/api/automatic-builds/select', { budgetBani: fixture.expectedGrandTotalBani });
        offers[4].availability = 'out_of_stock';
        const saved = await post(baseUrl, '/api/automatic-builds/save', {
            quote: selection.body.candidates[0].quote,
        });
        assert.equal(saved.status, 400);
        assert.ok(saved.body.reasons.some((reason: string) => reason.includes('not in stock')));
    });

    it('refuses changed budget context and rejects tampered quotes', async () => {
        const { baseUrl, offers } = await setup();
        const budgetBani = fixture.expectedGrandTotalBani;
        const selection = await post(baseUrl, '/api/automatic-builds/select', { budgetBani });
        const { quote } = selection.body.candidates[0];
        offers[0].price = { ...offers[0].price, amountBani: offers[0].price.amountBani + 1 };

        const attemptedBudgetChange = await post(baseUrl, '/api/automatic-builds/save', { quote, budgetBani: budgetBani + 1 });
        assert.equal(attemptedBudgetChange.status, 400);
        const overBudget = await post(baseUrl, '/api/automatic-builds/save', { quote });
        assert.equal(overBudget.status, 400);
        assert.ok(overBudget.body.reasons.some((reason: string) => reason.includes('exceeds the original budget')));
        const tampered = await post(baseUrl, '/api/automatic-builds/save', {
            quote: (quote[0] === 'a' ? 'b' : 'a') + quote.slice(1),
        });
        assert.equal(tampered.status, 400);
        assert.match(tampered.body.message, /Invalid build quote/);
    });

    it('carries structured requirements and locked parts through select and save', async () => {
        const { baseUrl } = await setup();
        const cpuId = fixture.components.find(component => component.type === 'CPU')!._id;

        const selection = await post(baseUrl, '/api/automatic-builds/select', {
            budgetBani: fixture.expectedGrandTotalBani,
            requirements: { profile: 'gaming', priorities: ['price'], lockedComponentIds: [cpuId] },
        });
        assert.equal(selection.status, 200);
        assert.equal(selection.body.status, 'success');
        assert.ok(selection.body.candidates.every((candidate: any) =>
            candidate.components.some((part: any) => part.componentId === cpuId)));

        // An unsupported profile is a 400 naming the supported vocabulary.
        const invalid = await post(baseUrl, '/api/automatic-builds/select', {
            budgetBani: fixture.expectedGrandTotalBani,
            requirements: { profile: 'mining' },
        });
        assert.equal(invalid.status, 400);
        assert.match(invalid.body.message, /gaming, workstation, office, home-theater/);

        // The signed quote binds the requirements: the save respects the locks.
        const saved = await post(baseUrl, '/api/automatic-builds/save', {
            quote: selection.body.candidates[0].quote,
        });
        assert.equal(saved.status, 200);
        assert.equal(saved.body.status, 'saved');
    });

    it('previews a GPU swap, then saves the alternative through its fresh quote', async () => {
        // A second GPU 39 999 bani cheaper than the fixture GPU, same specs.
        const gpu: any = fixture.components.find(component => component.type === 'GPU');
        const catalogue = fixture.components.map(component => ({
            ...component, price: 0, provenance: { sourceType: 'manufacturer', reviewStatus: 'reviewed' },
        }));
        const offers = fixture.offers.map(offer => ({
            ...offer,
            collectionState: {
                ...offer.collectionState,
                lastSuccessfulCheckAt: new Date(offer.collectionState.lastSuccessfulCheckAt),
                lastAttemptAt: new Date(offer.collectionState.lastAttemptAt),
            },
        }));
        const gpuOffer: any = offers.find((offer: any) => offer.componentId === gpu._id);
        const { baseUrl } = await setup({
            catalogue: [...catalogue, { ...gpu, _id: 'cccccccccccccccccccccccc', modelName: 'Alt GPU', price: 0, provenance: { sourceType: 'manufacturer', reviewStatus: 'reviewed' } }],
            offers: [...offers, {
                ...gpuOffer,
                _id: 'dddddddddddddddddddddddd',
                componentId: 'cccccccccccccccccccccccc',
                price: { amountBani: gpuOffer.price.amountBani - 39_999, currency: 'RON' },
                availability: 'in_stock',
            }],
        });

        const selection = await post(baseUrl, '/api/automatic-builds/select',
            { budgetBani: fixture.expectedGrandTotalBani });
        assert.equal(selection.body.status, 'success');
        const { quote, totalBani } = selection.body.candidates[0];

        // Preview before any save: the session must not exist yet. The
        // optimizer already picked the cheaper alt GPU, so the reference is
        // the alt and the only alternative is the original fixture GPU.
        const preview = await post(baseUrl, '/api/automatic-builds/preview-swaps',
            { quote, category: 'GPU' });
        assert.equal(preview.status, 200);
        assert.equal(preview.body.status, 'success');
        assert.equal(preview.body.referencePriceChanged, undefined);
        assert.equal(preview.body.alternatives.length, 1);
        const alternative = preview.body.alternatives[0];
        assert.equal(alternative.priceDifferenceBani, 39_999);
        assert.equal(alternative.newTotalBani, totalBani + 39_999);
        const detailsBeforeSave = await fetch(
            `${baseUrl}/api/session-builds/${preview.body.sessionId}/builds/${preview.body.buildId}`);
        assert.equal(detailsBeforeSave.status, 404);

        // Saving the alternative's own quote persists the projected build.
        const saved = await post(baseUrl, '/api/automatic-builds/save', { quote: alternative.quote });
        assert.equal(saved.status, 200);
        assert.equal(saved.body.status, 'saved');
        assert.equal(saved.body.totalBani, totalBani + 39_999);
    });

    it('ranks by profile-driven priorities and explains the evidence gap over HTTP', async () => {
        const { baseUrl } = await setup();

        // The gaming profile maps to performance → price; with no benchmark
        // evidence yet the order stays price-first and the gap is explained.
        const selection = await post(baseUrl, '/api/automatic-builds/select', {
            budgetBani: fixture.expectedGrandTotalBani,
            requirements: { profile: 'gaming' },
        });
        assert.equal(selection.status, 200);
        assert.equal(selection.body.status, 'success');
        assert.equal(selection.body.candidates[0].totalBani, fixture.expectedGrandTotalBani);
        assert.match(selection.body.candidates[0].rankingReasons[0],
            /'performance' ranking needs measured workload benchmarks/);

        // The saved build still carries the requirement-bound quote.
        const saved = await post(baseUrl, '/api/automatic-builds/save', {
            quote: selection.body.candidates[0].quote,
        });
        assert.equal(saved.status, 200);
        assert.equal(saved.body.status, 'saved');
    });

    it('answers the select endpoint with limit-reached when the search is cut short', async () => {
        // Four clones of every complete-PC part produce 4^9 combinations,
        // far beyond the default 25 000 explored nodes; the endpoint must
        // report limit-reached explicitly instead of pretending to be
        // exhaustive. Clones keep the fixture specs, so branches are
        // compatible and the limit, not incompatibility, stops the search.
        const catalogue: any[] = [];
        const offers: any[] = [];
        const collectionState = {
            ...fixture.offers[0].collectionState,
            lastSuccessfulCheckAt: new Date(fixture.offers[0].collectionState.lastSuccessfulCheckAt),
            lastAttemptAt: new Date(fixture.offers[0].collectionState.lastAttemptAt),
        };
        for (let copy = 0; copy < 4; copy += 1) {
            for (const component of fixture.components) {
                const id = `${copy}${component._id.slice(1)}`;
                catalogue.push({ ...component, _id: id, modelName: `${component.modelName} (option ${copy + 1})`, provenance: { sourceType: 'manufacturer', reviewStatus: 'reviewed' } });
                const offer = fixture.offers.find(entry => entry.componentId === component._id)!;
                offers.push({
                    _id: `${copy}${offer._id.slice(1)}`,
                    componentId: id,
                    price: { amountBani: offer.price.amountBani + copy, currency: 'RON' },
                    availability: 'in_stock',
                    collectionState,
                });
            }
        }
        const { baseUrl } = await setup({ catalogue, offers });

        const selection = await post(baseUrl, '/api/automatic-builds/select',
            { budgetBani: 10_000_000 });
        assert.equal(selection.status, 200);
        assert.equal(selection.body.status, 'limit-reached');
        assert.match(selection.body.message, /best builds found so far, ranked by price/);
        assert.ok(selection.body.candidates.length > 0);
        const saved = await post(baseUrl, '/api/automatic-builds/save', { quote: selection.body.candidates[0].quote });
        assert.equal(saved.body.status, 'saved');
    });
});
