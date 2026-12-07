import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { CANONICAL_CATEGORIES } from '../src/domain/catalog/categorySpecs';
import { evaluateOfferFreshness } from '../src/domain/catalog/offerFreshness';
import { ComponentRecord } from '../src/domain/compatibility/componentRecord';
import { EligibleOffer, OptimizerInput } from '../src/domain/builds/optimizerContract';
import { findCandidates } from '../src/domain/builds/optimizer';

// Runs the verified Stage 1 demo fixture through the Stage 2 optimizer at the
// recorded offer-check time context. The fixture carries one fresh in-stock
// RON offer per part, so the feasible set is exactly one complete build at
// the recorded total; one ban under the budget must exhaust the search and
// report no feasible build (not a limit stop, not invalid input).

interface FixtureOffer {
    _id: string;
    componentId: string;
    price: { amountBani: number; currency: string };
    availability: string;
    collectionState: {
        lastSuccessfulCheckAt: string;
        lastAttemptAt: string;
        lastOutcome: 'success' | 'unavailable' | 'blocked' | 'failed' | 'invalid';
    };
}

const fixture = JSON.parse(
    readFileSync(join(__dirname, 'fixtures', 'stage1DemoBuild.json'), 'utf8'),
) as {
    expectedGrandTotalBani: number;
    verifiedAt: string;
    offerFreshnessHours: number;
    components: { _id: string; type: string; modelName: string; specs: Record<string, unknown> }[];
    offers: FixtureOffer[];
};

const catalogue: ComponentRecord[] = fixture.components.map(component => ({
    ...component,
    // The legacy display price is unused by the optimizer; offers carry the
    // authoritative integer-bani amounts.
    price: 0,
}));

const offers: EligibleOffer[] = fixture.offers.flatMap(offer => {
    const { availability, collectionState, price } = offer;
    const now = new Date(fixture.verifiedAt);
    const lastSuccessfulCheckAt = new Date(collectionState.lastSuccessfulCheckAt);
    const lastAttemptAt = new Date(collectionState.lastAttemptAt);
    if (availability !== 'in_stock' || price.currency !== 'RON'
        || !(lastSuccessfulCheckAt <= now && lastAttemptAt <= now)
        || !evaluateOfferFreshness({
            collectionState: { ...collectionState, lastSuccessfulCheckAt, lastAttemptAt },
        }, fixture.offerFreshnessHours * 3600000, now).fresh) {
        return [];
    }
    return [{
        offerId: offer._id,
        componentId: offer.componentId,
        price: { amountBani: price.amountBani, currency: price.currency },
        availability,
    }];
});

function fixtureInput(budgetBani: number): OptimizerInput {
    return {
        catalogue,
        offers,
        requirements: { requiredCategories: [...CANONICAL_CATEGORIES] },
        budgetBani,
    };
}

describe('optimizer on the stage 1 demo fixture', () => {
    it('returns the complete verified build at exactly 1 614 991 bani', () => {
        const result = findCandidates(fixtureInput(fixture.expectedGrandTotalBani));
        assert.equal(result.status, 'success');
        if (result.status !== 'success') return;
        assert.equal(result.candidates.length, 1);

        const candidate = result.candidates[0];
        assert.equal(candidate.totalBani, 1_614_991);
        assert.equal(
            candidate.components.reduce((sum, part) => sum + part.priceBani, 0),
            candidate.totalBani,
        );
        assert.equal(candidate.components.length, CANONICAL_CATEGORIES.length);
        assert.deepEqual(
            candidate.components.map(part => part.category).sort(),
            [...CANONICAL_CATEGORIES].sort(),
        );
        // Every part is priced by the recorded fresh in-stock offer.
        const fixtureOffersByComponent = new Map(fixture.offers.map(offer => [offer.componentId, offer]));
        for (const part of candidate.components) {
            const recorded = fixtureOffersByComponent.get(part.componentId);
            assert.ok(recorded, `no recorded offer for component ${part.componentId}`);
            assert.equal(part.offerId, recorded!._id);
            assert.equal(part.priceBani, recorded!.price.amountBani);
        }
        assert.match(candidate.rankingReasons[0], /lowest parts total/i);
    });

    it('exhausts the search and reports no feasible build at one ban less', () => {
        const result = findCandidates(fixtureInput(fixture.expectedGrandTotalBani - 1));
        assert.deepEqual(result, { status: 'no-feasible-build' });
    });
});
