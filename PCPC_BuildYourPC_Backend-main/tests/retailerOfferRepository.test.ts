import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import mongoose from 'mongoose';
import RetailerOffer from '../src/models/retailerOffer';
import * as offers from '../src/repositories/retailerOfferRepository';
import { evaluateOfferFreshness } from '../src/domain/catalog/offerFreshness';

const originalFind = RetailerOffer.find;
const originalFindOne = RetailerOffer.findOne;
const originalCreate = RetailerOffer.create;
const originalUpdate = RetailerOffer.findByIdAndUpdate;
const originalFindAndUpdate = RetailerOffer.findOneAndUpdate;

afterEach(() => {
    RetailerOffer.find = originalFind;
    RetailerOffer.findOne = originalFindOne;
    RetailerOffer.create = originalCreate;
    RetailerOffer.findByIdAndUpdate = originalUpdate;
    RetailerOffer.findOneAndUpdate = originalFindAndUpdate;
});

const componentId = new mongoose.Types.ObjectId();

function offerFixture(overrides: Record<string, unknown> = {}) {
    return {
        componentId,
        retailer: 'evomag',
        retailerProductId: 'EVO-123',
        price: { amountBani: 82999, currency: 'RON' },
        availability: 'in_stock',
        collectionState: {
            lastSuccessfulCheckAt: new Date('2026-11-27T10:00:00Z'),
        },
        ...overrides,
    };
}

describe('retailer offer repository', () => {
    it('stores multiple offers for one component across retailers', async () => {
        const documents = [
            RetailerOffer.hydrate(offerFixture()),
            RetailerOffer.hydrate(offerFixture({
                _id: new mongoose.Types.ObjectId(),
                retailer: 'altex',
                retailerProductId: 'ALT-9',
                price: { amountBani: 84500, currency: 'RON' },
            })),
        ];
        // The repository chains .lean() on the synchronous query return value,
        // so the mock must not wrap it in a promise.
        (RetailerOffer as any).find = () => ({ lean: async () => documents.map(d => d.toObject()) });

        const results = await offers.findByComponent(String(componentId));
        assert.equal(results.length, 2);
        assert.deepEqual(
            results.map(o => o.retailer).sort(),
            ['altex', 'evomag']
        );
        assert.equal(results[0].price?.currency, 'RON');
        assert.equal(results[0].price?.amountBani % 1, 0);
    });

    it('a failed collection attempt records only the attempt, preserving price, availability and last success', async () => {
        let capturedUpdate: Record<string, unknown> | null = null;
        let capturedFilter: Record<string, unknown> | null = null;
        (RetailerOffer as any).findOneAndUpdate = async (
            filter: Record<string, unknown>,
            update: Record<string, unknown>
        ) => {
            capturedFilter = filter;
            capturedUpdate = update;
            return RetailerOffer.hydrate(offerFixture());
        };

        const startedAt = new Date('2026-11-27T11:00:00Z');
        await offers.recordFailedAttempt('offer-id', {
            outcome: 'failed',
            detail: 'connection timeout',
            notAfterLastAttemptAt: startedAt,
        });

        const set = (capturedUpdate as any)?.$set ?? {};
        assert.equal(set['collectionState.lastOutcome'], 'failed');
        assert.ok(set['collectionState.lastAttemptAt']);
        assert.equal(set['price'], undefined);
        assert.equal(set['availability'], undefined);
        assert.equal(set['collectionState.lastSuccessfulCheckAt'], undefined);
        // The stale-write guard is part of the query, not the update.
        assert.ok(Array.isArray((capturedFilter as any)?.$or));
    });

    it('a successful out-of-stock check refreshes availability without pretending success means in-stock', async () => {
        let capturedUpdate: Record<string, unknown> | null = null;
        (RetailerOffer as any).findOneAndUpdate = async (
            _filter: Record<string, unknown>,
            update: Record<string, unknown>
        ) => {
            capturedUpdate = update;
            return RetailerOffer.hydrate(offerFixture({ availability: 'out_of_stock' }));
        };

        const result = await offers.recordSuccessfulCheck('offer-id', {
            availability: 'out_of_stock',
        });

        const set = (capturedUpdate as any)?.$set ?? {};
        assert.equal(set['availability'], 'out_of_stock');
        assert.equal(set['collectionState.lastOutcome'], 'success');
        assert.ok(set['collectionState.lastSuccessfulCheckAt']);
        assert.equal(set['price'], undefined); // no price visible → known price kept
        assert.equal(result?.availability, 'out_of_stock');
    });

    it('a successful check with a price refreshes the integer-bani price', async () => {
        let capturedUpdate: Record<string, unknown> | null = null;
        (RetailerOffer as any).findOneAndUpdate = async (
            _filter: Record<string, unknown>,
            update: Record<string, unknown>
        ) => {
            capturedUpdate = update;
            return RetailerOffer.hydrate(offerFixture());
        };

        await offers.recordSuccessfulCheck('offer-id', {
            price: { amountBani: 81500, currency: 'RON' },
            availability: 'in_stock',
        });

        assert.deepEqual((capturedUpdate as any)?.$set?.price, {
            amountBani: 81500,
            currency: 'RON',
        });
    });

    it('an atomic write that matches nothing reports a stale attempt as null', async () => {
        (RetailerOffer as any).findOneAndUpdate = async (
            filter: Record<string, unknown>
        ) => {
            // Simulate another run having advanced lastAttemptAt past the
            // caller's start: the $or condition excludes the document.
            const document = RetailerOffer.hydrate(offerFixture({
                collectionState: { lastAttemptAt: new Date('2026-11-27T12:00:00Z') },
            }));
            const startedAt = new Date('2026-11-27T11:00:00Z');
            const attempt = document.get('collectionState.lastAttemptAt') as Date;
            return attempt.getTime() > startedAt.getTime() ? null : document;
        };

        const result = await offers.recordSuccessfulCheck('offer-id', {
            availability: 'in_stock',
            notAfterLastAttemptAt: new Date('2026-11-27T11:00:00Z'),
        });
        assert.equal(result, null);
    });

    it('rejects fractional, infinite and unsafe-integer bani amounts at the storage boundary', () => {
        for (const amountBani of [829.5, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
            const document = RetailerOffer.hydrate(offerFixture({ price: { amountBani, currency: 'RON' } }));
            const error = document.validateSync();
            assert.ok(error, `expected ${amountBani} to fail validation`);
            assert.match(error.message, /amountBani/);
        }
    });

    it('rejects non-RON currencies and invalid availability', () => {
        const eur = RetailerOffer.hydrate(offerFixture({ price: { amountBani: 100, currency: 'EUR' } }));
        assert.ok(eur.validateSync());

        const availability = RetailerOffer.hydrate(offerFixture({ availability: 'maybe' }));
        assert.ok(availability.validateSync());
    });

    it('enforces schema validators on updates', async () => {
        const capturedOptions: unknown[] = [];
        (RetailerOffer as any).findOneAndUpdate = async (
            _filter: unknown,
            _update: unknown,
            options: unknown
        ) => {
            capturedOptions.push(options);
            return RetailerOffer.hydrate(offerFixture());
        };

        await offers.recordSuccessfulCheck('offer-id', { availability: 'in_stock' });
        await offers.recordFailedAttempt('offer-id', { outcome: 'failed' });

        for (const options of capturedOptions) {
            assert.equal((options as any).runValidators, true);
            assert.equal((options as any).context, 'query');
        }
    });

    it('a successful check clears stale failure details via $unset', async () => {
        let capturedUpdate: Record<string, unknown> | null = null;
        (RetailerOffer as any).findOneAndUpdate = async (
            _filter: unknown,
            update: Record<string, unknown>
        ) => {
            capturedUpdate = update;
            return RetailerOffer.hydrate(offerFixture());
        };

        await offers.recordSuccessfulCheck('offer-id', { availability: 'in_stock' });

        assert.deepEqual((capturedUpdate as any)?.$unset, { 'collectionState.lastOutcomeDetail': '' });
        assert.equal((capturedUpdate as any)?.$set?.['collectionState.lastOutcomeDetail'], undefined);
    });

    it('creation maps to plain records with an explicit currency', async () => {
        (RetailerOffer as any).create = async (data: Record<string, unknown>) =>
            RetailerOffer.hydrate(data);

        const result = await offers.createOffer({
            componentId: String(componentId),
            retailer: 'evomag',
            retailerProductId: 'EVO-555',
            price: { amountBani: 120000, currency: 'RON' },
            availability: 'unknown',
        });

        assert.equal(result.price?.amountBani, 120000);
        assert.equal(result.availability, 'unknown');
        assert.ok(result.collectionState);
    });
});

describe('evaluateOfferFreshness', () => {
    const now = new Date('2026-11-27T12:00:00Z');
    const hour = 60 * 60 * 1000;

    it('reports never-collected offers as not fresh', () => {
        const decision = evaluateOfferFreshness({ collectionState: {} }, hour, now);
        assert.equal(decision.fresh, false);
        assert.equal(decision.reason, 'never-collected');
    });

    it('reports fresh offers after a recent successful check', () => {
        const decision = evaluateOfferFreshness(
            { collectionState: { lastSuccessfulCheckAt: new Date('2026-11-27T11:30:00Z') } },
            hour,
            now
        );
        assert.equal(decision.fresh, true);
    });

    it('reports stale offers past the configured threshold', () => {
        const decision = evaluateOfferFreshness(
            { collectionState: { lastSuccessfulCheckAt: new Date('2026-11-27T10:00:00Z') } },
            hour,
            now
        );
        assert.equal(decision.fresh, false);
        assert.equal(decision.reason, 'stale');
    });

    it('treats a later failed attempt as invalidating freshness', () => {
        const decision = evaluateOfferFreshness(
            {
                collectionState: {
                    lastSuccessfulCheckAt: new Date('2026-11-27T11:30:00Z'),
                    lastAttemptAt: new Date('2026-11-27T11:45:00Z'),
                    lastOutcome: 'failed',
                },
            },
            hour,
            now
        );
        assert.equal(decision.fresh, false);
        assert.equal(decision.reason, 'failed-collection');
    });

    it('treats a failure recorded at the same millisecond as the success as invalidating freshness', () => {
        const sameInstant = new Date('2026-11-27T11:30:00Z');
        const decision = evaluateOfferFreshness(
            {
                collectionState: {
                    lastSuccessfulCheckAt: sameInstant,
                    lastAttemptAt: new Date(sameInstant.getTime()),
                    lastOutcome: 'blocked',
                },
            },
            hour,
            now
        );
        assert.equal(decision.fresh, false);
        assert.equal(decision.reason, 'failed-collection');
    });
});
