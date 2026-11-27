// Freshness policy input for retailer offers. Chapter 5 implements scheduled
// collection and picks the configured thresholds; this pure helper defines the
// decision shape so the policy has exactly one meaning everywhere.

import { RetailerOfferRecord } from '../../repositories/retailerOfferRepository';

export interface FreshnessDecision {
    fresh: boolean;
    // Present when the offer is not fresh: why re-collection is needed.
    reason?: 'never-collected' | 'stale' | 'failed-collection';
}

export function evaluateOfferFreshness(
    offer: Pick<RetailerOfferRecord, 'collectionState'>,
    maxAgeMs: number,
    now: Date
): FreshnessDecision {
    const { lastSuccessfulCheckAt, lastAttemptAt, lastOutcome } = offer.collectionState ?? {};

    if (!lastSuccessfulCheckAt) {
        return { fresh: false, reason: 'never-collected' };
    }
    // A failure recorded at the same millisecond as the preceding success
    // still invalidates freshness — hence >=, not >.
    if (
        lastOutcome &&
        lastOutcome !== 'success' &&
        lastAttemptAt &&
        lastAttemptAt.getTime() >= lastSuccessfulCheckAt.getTime()
    ) {
        return { fresh: false, reason: 'failed-collection' };
    }
    if (now.getTime() - lastSuccessfulCheckAt.getTime() > maxAgeMs) {
        return { fresh: false, reason: 'stale' };
    }
    return { fresh: true };
}
