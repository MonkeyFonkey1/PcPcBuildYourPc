import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { BadRequestError } from '../src/errors/applicationErrors';
import * as componentRepository from '../src/repositories/componentRepository';
import * as retailerOfferRepository from '../src/repositories/retailerOfferRepository';
import * as sessionBuildRepository from '../src/repositories/sessionBuildRepository';
import * as optimizer from '../src/domain/builds/optimizer';
import {
    AutomaticSelectionResult,
    runAutomaticSelection,
} from '../src/services/autoSelectService';
import { CANONICAL_CATEGORIES } from '../src/domain/catalog/categorySpecs';

// Stage 3 service tests against the verified Stage 1 fixture, with patched
// repository and optimizer exports. No MongoDB, no network, fixed clock via
// the options.now injection.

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
    for (const namespace of [componentRepository, retailerOfferRepository, sessionBuildRepository, optimizer]) {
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

// Repository-shaped records: the fixture's ISO timestamps become Dates, as
// the offer repository would return them.
function fixtureCatalogue() {
    return fixture.components.map(component => ({ ...component, price: 0, provenance: { sourceType: 'manufacturer', reviewStatus: 'reviewed' } }));
}

function fixtureOffers(overrides: Record<string, (offer: any) => any> = {}) {
    return fixture.offers.map((offer, index) => {
        const base = {
            ...offer,
            collectionState: {
                ...offer.collectionState,
                lastSuccessfulCheckAt: new Date(offer.collectionState.lastSuccessfulCheckAt),
                lastAttemptAt: new Date(offer.collectionState.lastAttemptAt),
            },
        };
        const override = overrides[String(index)] ?? overrides[offer._id];
        return override ? override(base) : base;
    });
}

const VERIFIED_AT = new Date(fixture.verifiedAt);
const NOW = new Date(VERIFIED_AT.getTime() + 60_000);

let savedBuildCalls: unknown[] = [];
function patchRepositories(catalogue: unknown, offers: unknown): void {
    patch(componentRepository as any, 'findAll', async () => catalogue);
    patch(retailerOfferRepository as any, 'findAll', async () => offers);
    savedBuildCalls = [];
    patch(sessionBuildRepository as any, 'upsertAndSaveBuilds', async (...args: unknown[]) => {
        savedBuildCalls.push(args);
    });
}

async function run(budgetBani: number): Promise<AutomaticSelectionResult> {
    return runAutomaticSelection({ budgetBani }, { now: NOW });
}

describe('autoSelectService', () => {
    it('returns the complete verified build at the exact budget and saves nothing', async () => {
        patchRepositories(fixtureCatalogue(), fixtureOffers());
        const result = await run(fixture.expectedGrandTotalBani);

        assert.equal(result.status, 'success');
        if (result.status !== 'success') return;
        assert.equal(result.candidates.length, 1);
        const candidate = result.candidates[0];
        assert.equal(candidate.totalBani, fixture.expectedGrandTotalBani);
        assert.equal(candidate.components.length, CANONICAL_CATEGORIES.length);
        assert.deepEqual(
            candidate.components.map(part => part.category).sort(),
            [...CANONICAL_CATEGORIES].sort(),
        );
        const offersByComponent = new Map(fixture.offers.map(offer => [offer.componentId, offer]));
        for (const part of candidate.components) {
            assert.equal(part.offerId, offersByComponent.get(part.componentId)!._id);
            assert.equal(part.priceBani, offersByComponent.get(part.componentId)!.price.amountBani);
        }
        assert.equal(savedBuildCalls.length, 0);
    });

    it('reports no-feasible-build one ban below the exact budget', async () => {
        patchRepositories(fixtureCatalogue(), fixtureOffers());
        const result = await run(fixture.expectedGrandTotalBani - 1);
        assert.deepEqual(result, { status: 'no-feasible-build' });
        assert.equal(savedBuildCalls.length, 0);
    });

    it('skips orphaned offers while keeping feasible builds', async () => {
        const offers = fixtureOffers();
        patchRepositories(fixtureCatalogue(), [
            ...offers,
            { ...offers[0], _id: 'orphan', componentId: 'missing-component' },
        ]);
        assert.equal((await run(fixture.expectedGrandTotalBani)).status, 'success');
    });

    it('excludes archived, unresolved and AI-produced parts', async () => {
        for (const change of [
            { lifecycle: { status: 'archived' } },
            { lifecycle: { status: 'unresolved_match' } },
            { provenance: { sourceType: 'ai_generated', reviewStatus: 'unverified' } },
        ]) {
            const catalogue = fixtureCatalogue();
            patchRepositories([{ ...catalogue[0], ...change }, ...catalogue.slice(1)], fixtureOffers());
            assert.deepEqual(await run(fixture.expectedGrandTotalBani), { status: 'no-feasible-build' });
        }
    });

    it('uses complete per-field provenance for a component with an unverified overall label', async () => {
        const catalogue = fixtureCatalogue();
        const withSources = {
            ...catalogue[0],
            provenance: {
                sourceType: 'csv_import', reviewStatus: 'unverified',
                specSources: Object.keys(catalogue[0].specs).map(field => ({ field, importCandidateId: 'candidate' })),
            },
        };
        patchRepositories([withSources, ...catalogue.slice(1)], fixtureOffers());
        assert.equal((await run(fixture.expectedGrandTotalBani)).status, 'success');
    });

    it('ignores stale offers and reports no-feasible-build when nothing eligible remains', async () => {
        const stale = new Date(VERIFIED_AT.getTime() - 49 * 3600000);
        patchRepositories(fixtureCatalogue(), fixtureOffers({
            '6b1171167c8b3f607c9cd6ea': offer => ({
                ...offer,
                collectionState: {
                    ...offer.collectionState,
                    lastSuccessfulCheckAt: stale,
                    lastAttemptAt: stale,
                    lastOutcome: 'success',
                },
            }),
        }));
        const result = await run(fixture.expectedGrandTotalBani);
        assert.deepEqual(result, { status: 'no-feasible-build' });
    });

    it('ignores out-of-stock offers: the optimizer only sees usable offers', async () => {
        patchRepositories(fixtureCatalogue(), fixtureOffers({
            '6b1171167c8b3f607c9cd6ea': offer => ({ ...offer, availability: 'out_of_stock' }),
        }));
        const result = await run(fixture.expectedGrandTotalBani);
        assert.deepEqual(result, { status: 'no-feasible-build' });
    });

    it('rejects blocking unknowns under D14: no socket on the CPU means no feasible build', async () => {
        const catalogue = fixtureCatalogue().map(component =>
            component.type === 'CPU' ? { ...component, specs: { ...component.specs, socket: undefined } } : component,
        );
        patchRepositories(catalogue, fixtureOffers());
        const result = await run(fixture.expectedGrandTotalBani);
        assert.deepEqual(result, { status: 'no-feasible-build' });
    });

    it('keeps only candidates that pass independent revalidation when the search hits the limit', async () => {
        patchRepositories(fixtureCatalogue(), fixtureOffers());
        const offersByComponent = new Map(fixture.offers.map(offer => [offer.componentId, offer]));
        const validCandidate = {
            components: fixture.components.map(component => ({
                category: component.type,
                componentId: component._id,
                offerId: offersByComponent.get(component._id)!._id,
                priceBani: offersByComponent.get(component._id)!.price.amountBani,
            })),
            totalBani: fixture.expectedGrandTotalBani,
            rankingReasons: [],
        };
        const tamperedTotal = {
            ...validCandidate,
            totalBani: fixture.expectedGrandTotalBani + 100,
        };
        const unknownOffer = {
            ...validCandidate,
            components: validCandidate.components.map(part =>
                part.componentId === fixture.components[0]._id
                    ? { ...part, offerId: '000000000000000000000000' }
                    : part),
        };
        patch(optimizer as any, 'findCandidates', () => ({
            status: 'limit-reached',
            candidates: [tamperedTotal, unknownOffer, validCandidate],
        }));

        const result = await run(fixture.expectedGrandTotalBani);
        assert.equal(result.status, 'limit-reached');
        if (result.status !== 'limit-reached') return;
        assert.match(result.message, /best builds found so far, ranked by price/);
        assert.equal(result.candidates.length, 1);
        assert.equal(result.candidates[0].totalBani, fixture.expectedGrandTotalBani);
        assert.equal(savedBuildCalls.length, 0);
    });

    it('reports no-feasible-build when every candidate fails revalidation after a completed search', async () => {
        patchRepositories(fixtureCatalogue(), fixtureOffers());
        patch(optimizer as any, 'findCandidates', () => ({
            status: 'success',
            candidates: [{
                components: [],
                totalBani: 0,
                rankingReasons: [],
            }],
        }));
        const result = await run(fixture.expectedGrandTotalBani);
        assert.deepEqual(result, { status: 'no-feasible-build' });
    });

    it('rejects a non-positive or non-integer budget before touching the repositories', async () => {
        let repositoryCalls = 0;
        patch(componentRepository as any, 'findAll', async () => {
            repositoryCalls += 1;
            return [];
        });
        patch(retailerOfferRepository as any, 'findAll', async () => []);

        for (const budgetBani of [0, -5, 100.5, Number.NaN]) {
            await assert.rejects(
                () => runAutomaticSelection({ budgetBani }, { now: NOW }),
                (error: any) => {
                    assert.ok(error instanceof BadRequestError);
                    assert.equal(error.statusCode, 400);
                    return true;
                },
            );
        }
        assert.equal(repositoryCalls, 0);
    });
});

describe('autoSelectService stage 4 ranking', () => {
    it('maps profiles to default priorities and keeps the price-first order', async () => {
        patchRepositories(fixtureCatalogue(), fixtureOffers());
        const captured: any[] = [];
        const realFind = optimizer.findCandidates;
        patch(optimizer as any, 'findCandidates', (input: any) => {
            captured.push(input);
            return realFind(input);
        });

        for (const [profile, expected] of [
            ['gaming', ['performance', 'price']],
            ['workstation', ['performance', 'price']],
            ['office', ['price']],
            ['home-theater', ['quietness', 'price']],
        ] as const) {
            captured.length = 0;
            const result = await runAutomaticSelection({
                budgetBani: fixture.expectedGrandTotalBani,
                requirements: { profile },
            }, { now: NOW });
            assert.equal(result.status, 'success');
            assert.deepEqual(captured[0].requirements.rankingPriorities, expected);
        }

        // With no benchmark or noise evidence yet, the gaming profile keeps
        // the exact price-first order and explains the gap per candidate.
        const gaming = await runAutomaticSelection({
            budgetBani: fixture.expectedGrandTotalBani,
            requirements: { profile: 'gaming' },
        }, { now: NOW });
        assert.equal(gaming.status, 'success');
        if (gaming.status !== 'success') return;
        assert.match(gaming.candidates[0].rankingReasons[0],
            /'performance' ranking needs measured workload benchmarks/);
        assert.equal(gaming.candidates[0].totalBani, fixture.expectedGrandTotalBani);
    });

    it('lets explicit priorities override the profile defaults', async () => {
        patchRepositories(fixtureCatalogue(), fixtureOffers());
        const captured: any[] = [];
        const realFind = optimizer.findCandidates;
        patch(optimizer as any, 'findCandidates', (input: any) => {
            captured.push(input);
            return realFind(input);
        });

        const result = await runAutomaticSelection({
            budgetBani: fixture.expectedGrandTotalBani,
            requirements: { profile: 'gaming', priorities: ['upgradability', 'price'] },
        }, { now: NOW });
        assert.equal(result.status, 'success');
        assert.deepEqual(captured[0].requirements.rankingPriorities, ['upgradability', 'price']);
    });

    it('describes limit-reached results as the best found so far with the active ranking', async () => {
        patchRepositories(fixtureCatalogue(), fixtureOffers());
        patch(optimizer as any, 'findCandidates', () => ({
            status: 'limit-reached',
            candidates: [{
                components: fixture.components.map(component => ({
                    category: component.type,
                    componentId: component._id,
                    offerId: fixture.offers.find(offer => offer.componentId === component._id)!._id,
                    priceBani: fixture.offers.find(offer => offer.componentId === component._id)!.price.amountBani,
                })),
                totalBani: fixture.expectedGrandTotalBani,
                rankingReasons: [],
            }],
        }));
        const result = await runAutomaticSelection({
            budgetBani: fixture.expectedGrandTotalBani,
            requirements: { priorities: ['upgradability', 'price'] },
        }, { now: NOW });
        assert.equal(result.status, 'limit-reached');
        if (result.status !== 'limit-reached') return;
        assert.match(result.message, /best builds found so far, ranked by upgradability → price/);
    });
});

// Stage 4 prompt 1: structured requirements. Profiles and priorities are
// validated labels; locked parts must exist, be selectable and not conflict.
// The fixture CPU costs 220 999 bani; the alternative CPU below costs more,
// so budget-only requests keep the original verified build.
const CPU_ID = '6b1171167c8b3f607c9cd66c';
const CPU_OFFER_ID = '6b1171167c8b3f607c9cd672';
const ALT_CPU_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';
// The fixture CPU costs 220 999 bani, so a 400 000 bani alternative can never
// be financed at the verified budget, while a 200 000 bani one can replace it.
function withAltCpu(priceBani = 400_000) {
    const cpu = fixture.components.find(component => component._id === CPU_ID)!;
    const cpuOffer = fixtureOffers().find(offer => offer._id === CPU_OFFER_ID)!;
    return {
        catalogue: [
            ...fixtureCatalogue(),
            { ...cpu, _id: ALT_CPU_ID, modelName: 'Alt CPU', price: 0, provenance: { sourceType: 'manufacturer', reviewStatus: 'reviewed' } },
        ],
        offers: [
            ...fixtureOffers(),
            {
                ...cpuOffer,
                _id: 'bbbbbbbbbbbbbbbbbbbbbbbb',
                componentId: ALT_CPU_ID,
                price: { amountBani: priceBani, currency: 'RON' },
                availability: 'in_stock',
            },
        ],
    };
}

function reasonsOf(error: any): string[] {
    return error?.payload?.reasons ?? [];
}

describe('autoSelectService stage 4 requirements', () => {
    it('accepts supported profiles and priorities without changing the price-first result', async () => {
        patchRepositories(fixtureCatalogue(), fixtureOffers());
        const result = await runAutomaticSelection({
            budgetBani: fixture.expectedGrandTotalBani,
            requirements: { profile: 'gaming', priorities: ['performance', 'price'] },
        }, { now: NOW });
        assert.equal(result.status, 'success');
        if (result.status !== 'success') return;
        assert.equal(result.candidates[0].totalBani, fixture.expectedGrandTotalBani);
    });

    it('rejects unsupported profiles and priorities and duplicate priorities', async () => {
        patchRepositories(fixtureCatalogue(), fixtureOffers());
        await assert.rejects(
            () => runAutomaticSelection({
                budgetBani: fixture.expectedGrandTotalBani,
                requirements: { profile: 'mining' as never },
            }, { now: NOW }),
            (error: any) => {
                assert.ok(error instanceof BadRequestError);
                assert.ok(reasonsOf(error)[0].includes('gaming, workstation, office, home-theater'));
                return true;
            },
        );
        await assert.rejects(
            () => runAutomaticSelection({
                budgetBani: fixture.expectedGrandTotalBani,
                requirements: { priorities: ['prestige' as never] },
            }, { now: NOW }),
            (error: any) => {
                assert.ok(error instanceof BadRequestError);
                assert.ok(reasonsOf(error)[0].includes('price, performance, quietness, upgradability'));
                return true;
            },
        );
        await assert.rejects(
            () => runAutomaticSelection({
                budgetBani: fixture.expectedGrandTotalBani,
                requirements: { priorities: ['price', 'price'] },
            }, { now: NOW }),
            (error: any) => {
                assert.ok(error instanceof BadRequestError);
                assert.ok(reasonsOf(error)[0].includes("repeats 'price'"));
                return true;
            },
        );
    });

    it('rejects locks that are unknown or not selectable', async () => {
        patchRepositories(fixtureCatalogue(), fixtureOffers());
        await assert.rejects(
            () => runAutomaticSelection({
                budgetBani: fixture.expectedGrandTotalBani,
                requirements: { lockedComponentIds: ['000000000000000000000000'] },
            }, { now: NOW }),
            (error: any) => {
                assert.ok(error instanceof BadRequestError);
                assert.ok(reasonsOf(error)[0].includes('is not in the catalogue'));
                return true;
            },
        );

        const aiCatalogue = fixtureCatalogue().map(component =>
            component._id === CPU_ID
                ? { ...component, provenance: { sourceType: 'ai_generated', reviewStatus: 'unverified' } }
                : component);
        patchRepositories(aiCatalogue, fixtureOffers());
        await assert.rejects(
            () => runAutomaticSelection({
                budgetBani: fixture.expectedGrandTotalBani,
                requirements: { lockedComponentIds: [CPU_ID] },
            }, { now: NOW }),
            (error: any) => {
                assert.ok(error instanceof BadRequestError);
                assert.ok(reasonsOf(error)[0].includes('is not eligible for automatic selection'));
                return true;
            },
        );
    });

    it('rejects two locks for the same category', async () => {
        const { catalogue, offers } = withAltCpu();
        patchRepositories(catalogue, offers);
        await assert.rejects(
            () => runAutomaticSelection({
                budgetBani: fixture.expectedGrandTotalBani,
                requirements: { lockedComponentIds: [CPU_ID, ALT_CPU_ID] },
            }, { now: NOW }),
            (error: any) => {
                assert.ok(error instanceof BadRequestError);
                assert.ok(reasonsOf(error).some(reason => reason.includes("both 'CPU' parts")));
                return true;
            },
        );
    });

    it('honours a valid lock in every candidate and counts it toward the budget', async () => {
        patchRepositories(fixtureCatalogue(), fixtureOffers());
        const result = await runAutomaticSelection({
            budgetBani: fixture.expectedGrandTotalBani,
            requirements: { lockedComponentIds: [CPU_ID] },
        }, { now: NOW });
        assert.equal(result.status, 'success');
        if (result.status !== 'success') return;
        assert.ok(result.candidates.every(candidate =>
            candidate.components.some(part => part.componentId === CPU_ID)));

        // The alternative CPU is more expensive: locking it succeeds only at
        // the exact budget that covers it — locks are financed, not free.
        const { catalogue, offers } = withAltCpu(400_000);
        patchRepositories(catalogue, offers);
        const lockedTotal = fixture.expectedGrandTotalBani - 220_999 + 400_000;
        const locked = await runAutomaticSelection({
            budgetBani: lockedTotal,
            requirements: { lockedComponentIds: [ALT_CPU_ID] },
        }, { now: NOW });
        assert.equal(locked.status, 'success');
        if (locked.status !== 'success') return;
        assert.equal(locked.candidates[0].totalBani, lockedTotal);

        const oneBanShort = await runAutomaticSelection({
            budgetBani: lockedTotal - 1,
            requirements: { lockedComponentIds: [ALT_CPU_ID] },
        }, { now: NOW });
        assert.equal(oneBanShort.status, 'no-feasible-build');
    });

    it('explains when a valid lock prevents a feasible build', async () => {
        const { catalogue, offers } = withAltCpu();
        patchRepositories(catalogue, offers);
        const withoutLocks = await runAutomaticSelection(
            { budgetBani: fixture.expectedGrandTotalBani }, { now: NOW });
        assert.equal(withoutLocks.status, 'success');

        const result = await runAutomaticSelection({
            budgetBani: fixture.expectedGrandTotalBani,
            requirements: { lockedComponentIds: [ALT_CPU_ID] },
        }, { now: NOW });
        assert.equal(result.status, 'no-feasible-build');
        if (result.status !== 'no-feasible-build') return;
        assert.ok(result.reasons!.some(reason =>
            reason.includes(ALT_CPU_ID) && reason.includes('exceeds the budget')));
    });

    it('reports a valid lock with no eligible offer', async () => {
        const { catalogue, offers } = withAltCpu(200_000);
        const noStockOffers = offers.map(offer =>
            offer._id === CPU_OFFER_ID ? { ...offer, availability: 'out_of_stock' } : offer);
        patchRepositories(catalogue, noStockOffers);

        const result = await runAutomaticSelection({
            budgetBani: fixture.expectedGrandTotalBani,
            requirements: { lockedComponentIds: [CPU_ID] },
        }, { now: NOW });
        assert.equal(result.status, 'no-feasible-build');
        if (result.status !== 'no-feasible-build') return;
        assert.ok(result.reasons!.some(reason =>
            reason.includes(CPU_ID) && reason.includes('no eligible offer')));
    });

    it('keeps plain no-feasible-build when the locks are not the cause', async () => {
        patchRepositories(fixtureCatalogue(), fixtureOffers());
        const result = await runAutomaticSelection({
            budgetBani: fixture.expectedGrandTotalBani - 1,
            requirements: { lockedComponentIds: [CPU_ID] },
        }, { now: NOW });
        assert.deepEqual(result, { status: 'no-feasible-build' });
    });
});
