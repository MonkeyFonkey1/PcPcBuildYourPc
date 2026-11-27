import * as offerRepository from '../repositories/retailerOfferRepository';
import { RetailerOfferRecord } from '../repositories/retailerOfferRepository';
import { fetchEvomagPage } from '../integrations/evomag/evomagClient';
import { parseEvomagPage } from '../integrations/evomag/evomagParser';
import { getConfig } from '../config/env';
import * as componentRepository from '../repositories/componentRepository';
import { parseAmountToBani, MoneyError } from '../domain/catalog/money';

// Offer refresh: re-checks evoMAG offer pages and records outcomes through
// the Chapter 4 offer repository. Rules (docs/chapters/05-import-and-review.md):
//
// - A failed/blocked/invalid attempt records only the attempt: the last known
//   price and availability survive, and lastSuccessfulCheckAt does not move.
// - A page fetched successfully WITHOUT a usable price is an 'invalid'
//   outcome — it must not make an old quote newly eligible.
// - A successfully detected out-of-stock is a success outcome.
// - Removed pages are 'unavailable' attempts; saved build history is never
//   deleted.
// - Overlapping runs are prevented by a module-level lock, and stale results
//   cannot overwrite newer data because updates are skipped when another run
//   already attempted the same offer after this run started.

let refreshInProgress = false;

export interface RefreshSummary {
    attempted: number;
    refreshed: number;
    outOfStock: number;
    missingPrice: number;
    unavailable: number;
    failed: number;
    skipped: number;
    lockBusy?: boolean;
}

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

type RefreshOutcome = 'refreshed' | 'outOfStock' | 'missingPrice' | 'unavailable' | 'failed';

async function refreshOneOffer(
    offer: RetailerOfferRecord,
    startedAt: Date,
    expectedMpn: string | undefined
): Promise<RefreshOutcome | 'skipped'> {
    if (!offer.url) {
        return 'skipped';
    }

    // Note: the loaded timestamp is only a cheap pre-check. The authoritative
    // stale-result protection is the atomic condition in the repository —
    // the write itself is skipped when another attempt recorded itself after
    // this run started its fetch.
    const lastAttempt = offer.collectionState?.lastAttemptAt;
    if (lastAttempt && lastAttempt.getTime() > startedAt.getTime()) {
        return 'skipped';
    }

    const fetchOutcome = await fetchEvomagPage(offer.url);
    if (fetchOutcome.status !== 'ok') {
        const outcomeByStatus = {
            not_found: 'unavailable',
            blocked: 'failed',
            rate_limited: 'failed',
            error: 'failed',
        } as const;
        const recorded = await offerRepository.recordFailedAttempt(String(offer._id), {
            outcome: outcomeByStatus[fetchOutcome.status],
            detail: 'detail' in fetchOutcome ? fetchOutcome.detail : undefined,
            notAfterLastAttemptAt: startedAt,
        });
        return recorded === null ? 'skipped' : outcomeByStatus[fetchOutcome.status];
    }

    const parsed = parseEvomagPage(fetchOutcome.html);
    if (parsed.status !== 'parsed') {
        // Page fetched but no validated current price: never refresh an old
        // quote's freshness with an unvalidated page.
        const recorded = await offerRepository.recordFailedAttempt(String(offer._id), {
            outcome: 'invalid',
            detail: parsed.issue ?? 'page could not be parsed into a current offer',
            notAfterLastAttemptAt: startedAt,
        });
        return recorded === null ? 'skipped' : 'missingPrice';
    }

    if (parsed.priceRon === undefined) {
        const recorded = await offerRepository.recordFailedAttempt(String(offer._id), {
            outcome: 'invalid',
            detail: 'parsed page carries no price',
            notAfterLastAttemptAt: startedAt,
        });
        return recorded === null ? 'skipped' : 'missingPrice';
    }

    // The page must still be the stored component's product: a different MPN
    // means the URL now serves another product (or the mapping was wrong), and
    // its price must never refresh this offer.
    if (expectedMpn && parsed.mpn && parsed.mpn !== expectedMpn) {
        const recorded = await offerRepository.recordFailedAttempt(String(offer._id), {
            outcome: 'invalid',
            detail: `page shows product ${parsed.mpn}, offer belongs to ${expectedMpn}`,
            notAfterLastAttemptAt: startedAt,
        });
        return recorded === null ? 'skipped' : 'failed';
    }

    // Only RON prices may enter the offer model; anything else is recorded as
    // an invalid attempt and never converted.
    if ((parsed.currency ?? '').toUpperCase() !== 'RON') {
        const recorded = await offerRepository.recordFailedAttempt(String(offer._id), {
            outcome: 'invalid',
            detail: `page currency ${parsed.currency} is not RON`,
            notAfterLastAttemptAt: startedAt,
        });
        return recorded === null ? 'skipped' : 'missingPrice';
    }

    let amountBani: number;
    try {
        amountBani = parseAmountToBani(parsed.priceRon);
    } catch (error) {
        // A price that fails the central parser is not a usable current price.
        const recorded = await offerRepository.recordFailedAttempt(String(offer._id), {
            outcome: 'invalid',
            detail: `price could not be converted: ${error instanceof MoneyError ? error.message : String(error)}`,
            notAfterLastAttemptAt: startedAt,
        });
        return recorded === null ? 'skipped' : 'missingPrice';
    }

    const recorded = await offerRepository.recordSuccessfulCheck(String(offer._id), {
        price: { amountBani, currency: 'RON' },
        availability: parsed.availability,
        notAfterLastAttemptAt: startedAt,
    });
    return recorded === null
        ? 'skipped'
        : parsed.availability === 'out_of_stock' ? 'outOfStock' : 'refreshed';
}

// Refreshes evoMAG offers. Without componentIds, every offer whose URL points
// at a configured source host is refreshed. Returns per-outcome counts.
export async function refreshOffers(componentIds?: string[]): Promise<RefreshSummary> {
    if (refreshInProgress) {
        return {
            attempted: 0, refreshed: 0, outOfStock: 0, missingPrice: 0,
            unavailable: 0, failed: 0, skipped: 0, lockBusy: true,
        };
    }
    refreshInProgress = true;

    const summary: RefreshSummary = {
        attempted: 0, refreshed: 0, outOfStock: 0, missingPrice: 0,
        unavailable: 0, failed: 0, skipped: 0,
    };

    try {
        const config = getConfig();
        const startedAt = new Date();

        const offers: RetailerOfferRecord[] = [];
        const mpnByComponentId = new Map<string, string>();
        if (componentIds && componentIds.length > 0) {
            for (const componentId of componentIds) {
                const component = await componentRepository.findById(componentId);
                if (component) {
                    mpnByComponentId.set(componentId, component.mpn ?? '');
                }
                offers.push(...(await offerRepository.findByComponent(componentId)));
            }
        } else {
            for (const component of await componentRepository.findAll()) {
                const id = String((component as { _id?: unknown })._id ?? '');
                mpnByComponentId.set(id, component.mpn ?? '');
                offers.push(
                    ...(await offerRepository.findByComponent(id))
                );
            }
        }

        const refreshable = offers.filter(offer => Boolean(offer.url));
        for (const offer of refreshable) {
            summary.attempted += 1;
            const componentId = String(offer.componentId ?? '');
            const outcome = await refreshOneOffer(offer, startedAt, mpnByComponentId.get(componentId) || undefined);
            if (outcome !== 'skipped') {
                summary[outcome] += 1;
            } else {
                summary.skipped += 1;
            }
            // Conservative pacing between retailer requests.
            if (config.offerRefreshDelayMs > 0) {
                await sleep(config.offerRefreshDelayMs);
            }
        }

        return summary;
    } finally {
        refreshInProgress = false;
    }
}

export function isRefreshInProgress(): boolean {
    return refreshInProgress;
}
