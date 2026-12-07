import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { CANONICAL_CATEGORIES, canonicalCategory } from '../src/domain/catalog/categorySpecs';
import { evaluateOfferFreshness } from '../src/domain/catalog/offerFreshness';
import { checkBuild } from '../src/domain/compatibility/engine';

interface RecordedOffer {
    _id: string;
    componentId: string;
    retailer: string;
    retailerProductId: string;
    url: string;
    price: { amountBani: number; currency: string };
    availability: string;
    collectionState: {
        lastSuccessfulCheckAt: string;
        lastAttemptAt: string;
        lastOutcome: 'success' | 'unavailable' | 'blocked' | 'failed' | 'invalid';
    };
}

// Replay the recorded catalogue and offer checks at the evidence timestamp.
// This test is independent of MongoDB, retailer network calls and wall time.
const fixture = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'stage1DemoBuild.json'), 'utf8')) as {
    verifiedAt: string;
    offerFreshnessHours: number;
    expectedGrandTotalBani: number;
    components: { _id: string; type: string; modelName: string; specs: Record<string, unknown> }[];
    offers: RecordedOffer[];
};

describe('stage 1 demo build fixture', () => {
    it('includes all component categories and passes the active compatibility rules', () => {
        const categories = fixture.components.map(component => canonicalCategory(component.type));
        assert.deepEqual(categories.sort(), [...CANONICAL_CATEGORIES].sort());

        const build = fixture.components.map(component => {
            const offer = fixture.offers.find(entry => entry.componentId === component._id);
            assert.ok(offer, `missing offer for ${component.modelName}`);
            return { ...component, price: offer.price.amountBani / 100 };
        });
        const report = checkBuild(build);

        assert.equal(report.overall, 'compatible');
        assert.deepEqual(report.results.filter(result => result.status !== 'compatible'), []);
        const byRule = new Map(report.results.map(result => [result.rule, result.status]));
        for (const rule of ['cpu-socket', 'gpu-case-height', 'storage-m2-fit', 'psu-wattage']) {
            assert.equal(byRule.get(rule), 'compatible', rule);
        }
    });

    it('prices every component with a distinct fresh in-stock RON offer', () => {
        const checkedAt = new Date(fixture.verifiedAt);
        assert.ok(Number.isFinite(checkedAt.getTime()));
        const maxAgeMs = fixture.offerFreshnessHours * 3600000;
        assert.ok(maxAgeMs > 0);
        const componentIds = fixture.components.map(component => component._id).sort();
        assert.equal(new Set(componentIds).size, componentIds.length);
        assert.deepEqual(fixture.offers.map(offer => offer.componentId).sort(), componentIds);
        assert.equal(new Set(fixture.offers.map(offer => offer._id)).size, fixture.offers.length);

        let totalBani = 0;
        for (const offer of fixture.offers) {
            assert.match(offer._id, /^[0-9a-f]{24}$/);
            assert.ok(offer.retailer && offer.retailerProductId && offer.url);
            assert.equal(offer.price.currency, 'RON');
            assert.equal(offer.availability, 'in_stock');
            assert.ok(Number.isSafeInteger(offer.price.amountBani) && offer.price.amountBani > 0);
            const lastSuccessfulCheckAt = new Date(offer.collectionState.lastSuccessfulCheckAt);
            const lastAttemptAt = new Date(offer.collectionState.lastAttemptAt);
            assert.ok(lastSuccessfulCheckAt <= checkedAt && lastAttemptAt <= checkedAt);
            assert.equal(evaluateOfferFreshness({
                collectionState: { ...offer.collectionState, lastSuccessfulCheckAt, lastAttemptAt },
            }, maxAgeMs, checkedAt).fresh, true, offer.retailerProductId);
            totalBani += offer.price.amountBani;
        }
        assert.equal(totalBani, fixture.expectedGrandTotalBani);
    });
});
