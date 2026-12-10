// Deterministic backtracking optimizer (Chapter 8 Stage 2, D11/D16).
//
// Pure domain: validated OptimizerInput in, OptimizerResult out. No MongoDB,
// HTTP, provider calls, wall clock or randomness; every iteration order is
// fixed so identical inputs produce identical results.
//
// Search shape: one component per required category (Stage 4 adds quantity
// planning), categories visited in the order given by requirements. For each
// category the choices are the catalogue components of that category that
// have at least one eligible offer, ordered by component id; each component
// is priced with its cheapest eligible offer (offer id breaks price ties) —
// a more expensive offer of the same component never produces a better
// build, so enumerating it would only add dominated candidates.
//
// Safe pruning only; the exhaustive-enumeration test in
// tests/optimizerSearch.test.ts guards this:
// - Budget: a branch is cut when the current total plus the sum of the
//   cheapest offer in every remaining category exceeds the budget. The bound
//   never overestimates a completion, so no feasible build is discarded.
// - Compatibility: a branch is cut when the shared engine reports an
//   incompatible result for the partial build. Rules only report results
//   when both parties are present, and an incompatible pair stays
//   incompatible no matter what is added later, so this cannot discard a
//   feasible completion. Blocking unknowns are NOT used for pruning: they
//   are rejected on complete candidates under D14/D18 (a rule could in
//   principle resolve an unknown once more context exists).
//
// The caller revalidates any accepted build (engine, freshness, totals)
// before saving or returning it (D09).

import { checkBuild } from '../compatibility/engine';
import { ComponentRecord } from '../compatibility/componentRecord';
import { canonicalCategory, Category } from '../catalog/categorySpecs';
import { formatBani } from '../catalog/money';
import {
    EligibleOffer,
    OptimizerInput,
    OptimizerResult,
    RankedBuildCandidate,
    SelectedComponent,
    validateOptimizerInput,
} from './optimizerContract';
import {
    RankingPriority,
    UpgradabilityEvidence,
    compareUpgradability,
    hasFullUpgradabilityEvidence,
    rankingGapExplanation,
    upgradabilityEvidence,
    upgradabilityRankingReason,
} from './buildRanking';

interface ComponentChoice {
    componentId: string;
    offer: EligibleOffer;
    component: ComponentRecord;
}

interface CategoryChoices {
    category: Category;
    // Sorted by componentId for deterministic iteration.
    choices: ComponentChoice[];
    // Cheapest offer price across choices; the safe budget-pruning bound.
    minPriceBani: number;
}

function compareIds(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0;
}

function cheapestOffers(offers: EligibleOffer[]): Map<string, EligibleOffer> {
    const offersByComponent = new Map<string, EligibleOffer>();
    for (const offer of offers) {
        const current = offersByComponent.get(offer.componentId);
        if (!current || offer.price.amountBani < current.price.amountBani
            || (offer.price.amountBani === current.price.amountBani
                && compareIds(offer.offerId, current.offerId) < 0)) {
            offersByComponent.set(offer.componentId, offer);
        }
    }
    return offersByComponent;
}

function buildCategoryChoices(
    category: Category,
    catalogue: ComponentRecord[],
    offersByComponent: Map<string, EligibleOffer>,
    lockedComponentId: string | undefined,
): CategoryChoices {
    const choices: ComponentChoice[] = [];
    for (const component of catalogue) {
        if (canonicalCategory(component.type) !== category) continue;
        const componentId = component._id as string;
        if (lockedComponentId !== undefined && componentId !== lockedComponentId) continue;
        const offer = offersByComponent.get(componentId);
        if (offer) choices.push({ componentId, offer, component });
    }
    choices.sort((a, b) => compareIds(a.componentId, b.componentId));

    const minPriceBani = choices.reduce(
        (min, choice) => Math.min(min, choice.offer.price.amountBani),
        Number.MAX_SAFE_INTEGER,
    );

    return { category, choices, minPriceBani };
}

// A complete candidate is acceptable only when the shared engine reports no
// incompatible result and no blocking unknown (D14/D18 policy for automatic
// selection).
function isAcceptable(componentRecords: ComponentRecord[]): boolean {
    const { results } = checkBuild(componentRecords);
    return !results.some(result =>
        result.status === 'incompatible'
        || (result.status === 'unknown' && result.blocking)
    );
}

export const DEFAULT_MAX_CANDIDATES = 5;
export const DEFAULT_MAX_EXPLORED_NODES = 25_000;

function priceRankingReason(totalBani: number, lowestBani: number, feasibleCount: number): string {
    const lowest = formatBani(lowestBani);
    if (totalBani === lowestBani) {
        return `Lowest parts total ${lowest} RON among the ${feasibleCount} feasible build(s) found; every part uses its cheapest eligible offer.`;
    }
    const diff = totalBani - lowestBani;
    return `Parts total ${formatBani(totalBani)} RON: ${formatBani(diff)} RON above the lowest-priced build found (${lowest} RON).`;
}

function compareCandidates(a: RankedBuildCandidate, b: RankedBuildCandidate): number {
    if (a.totalBani !== b.totalBani) return a.totalBani - b.totalBani;
    for (let index = 0; index < a.components.length; index += 1) {
        const order = compareIds(a.components[index].componentId, b.components[index].componentId);
        if (order !== 0) return order;
    }
    return 0;
}

function retainCandidate(
    best: RankedBuildCandidate[],
    candidate: RankedBuildCandidate,
    maxCandidates: number,
    compare: (a: RankedBuildCandidate, b: RankedBuildCandidate) => number,
): void {
    let low = 0;
    let high = best.length;
    while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (compare(candidate, best[middle]) < 0) high = middle;
        else low = middle + 1;
    }
    if (low >= maxCandidates) return;
    if (best.length === maxCandidates) best.pop();
    best.splice(low, 0, candidate);
}

export function findCandidates(input: OptimizerInput): OptimizerResult {
    validateOptimizerInput(input);

    const lockedIds = new Set(input.requirements.lockedComponentIds);
    const lockedByCategory = new Map<Category, string>();
    for (const component of input.catalogue) {
        const id = component._id as string;
        if (lockedIds.has(id)) lockedByCategory.set(canonicalCategory(component.type)!, id);
    }
    const offersByComponent = cheapestOffers(input.offers);
    const categories = input.requirements.requiredCategories.map(category =>
        buildCategoryChoices(category, input.catalogue, offersByComponent, lockedByCategory.get(category)),
    );

    // A category with no choosable component (no offer, or a locked part
    // without one) makes the problem infeasible without any search.
    if (categories.some(category => category.choices.length === 0)) {
        return { status: 'no-feasible-build' };
    }

    const maxExploredNodes = input.limits?.maxExploredNodes ?? DEFAULT_MAX_EXPLORED_NODES;
    const maxCandidates = input.limits?.maxCandidates ?? DEFAULT_MAX_CANDIDATES;
    let exploredNodes = 0;
    let limitReached = false;

    // Stage 4 ranking: priorities order candidates lexicographically by
    // evidence, then the exact parts total, then the stable id tie-breakers.
    // Priorities without evidence contribute nothing to the order.
    const rankingPriorities = input.requirements.rankingPriorities ?? [];
    let rankByUpgradability = rankingPriorities.includes('upgradability');
    const upgradabilityByCandidate = new WeakMap<RankedBuildCandidate, Required<UpgradabilityEvidence>>();
    const compareRanked = (a: RankedBuildCandidate, b: RankedBuildCandidate): number => {
        for (const priority of rankingPriorities) {
            if (priority === 'price') {
                if (a.totalBani !== b.totalBani) return a.totalBani - b.totalBani;
            } else if (priority === 'upgradability') {
                const order = compareUpgradability(
                    upgradabilityByCandidate.get(a)!,
                    upgradabilityByCandidate.get(b)!,
                );
                if (order !== 0) return order;
            }
            // 'performance' and 'quietness' have no catalogue evidence yet
            // and never reorder candidates; they are explained as gaps.
        }
        return compareCandidates(a, b);
    };

    let feasibleCount = 0;
    const bestByPrice: RankedBuildCandidate[] = [];
    const bestWithUpgradability: RankedBuildCandidate[] = [];
    const selected: SelectedComponent[] = [];
    const records: ComponentRecord[] = [];

    const remainingMinBani = new Array<number>(categories.length + 1);
    remainingMinBani[categories.length] = 0;
    for (let index = categories.length - 1; index >= 0; index -= 1) {
        remainingMinBani[index] = remainingMinBani[index + 1] + categories[index].minPriceBani;
    }

    function search(categoryIndex: number, totalSoFar: number): void {
        if (limitReached) return;
        if (categoryIndex === categories.length) {
            if (isAcceptable(records)) {
                feasibleCount += 1;
                const candidate: RankedBuildCandidate = {
                    components: [...selected],
                    totalBani: totalSoFar,
                    rankingReasons: [],
                };
                retainCandidate(bestByPrice, candidate, maxCandidates, compareCandidates);
                if (rankByUpgradability) {
                    const evidence = upgradabilityEvidence(records);
                    if (hasFullUpgradabilityEvidence(evidence)) {
                        upgradabilityByCandidate.set(candidate, evidence);
                        retainCandidate(bestWithUpgradability, candidate, maxCandidates, compareRanked);
                    } else {
                        // Use the same fallback for every build, including ones
                        // previously dropped from the upgradability shortlist.
                        rankByUpgradability = false;
                        bestWithUpgradability.length = 0;
                    }
                }
            }
            return;
        }

        const category = categories[categoryIndex];
        for (const choice of category.choices) {
            // Each candidate assignment attempted is one explored node.
            if (exploredNodes === maxExploredNodes) {
                limitReached = true;
                return;
            }
            exploredNodes += 1;

            const price = choice.offer.price.amountBani;
            // Safe budget pruning: even the cheapest possible completion
            // must stay within budget.
            if (totalSoFar + price + remainingMinBani[categoryIndex + 1] > input.budgetBani) {
                continue;
            }

            // Safe compatibility pruning: an incompatible result among the
            // components picked so far cannot be repaired later.
            records.push(choice.component);
            const branchHasIncompatible = checkBuild(records).results.some(
                result => result.status === 'incompatible',
            );
            if (branchHasIncompatible) {
                records.pop();
                continue;
            }

            selected.push({
                category: category.category,
                componentId: choice.componentId,
                offerId: choice.offer.offerId,
                priceBani: price,
            });
            search(categoryIndex + 1, totalSoFar + price);
            selected.pop();
            records.pop();

            if (limitReached) return;
        }
    }

    search(0, 0);

    // One line per requested priority without evidence (the gap), the
    // upgradability evidence when requested, and finally the price fact. A
    // budget-only request keeps the single Stage 2 price line unchanged.
    const rankingReasonsFor = (candidate: RankedBuildCandidate): string[] => {
        const reasons: string[] = [];
        for (const priority of rankingPriorities) {
            if (priority === 'upgradability') {
                reasons.push(rankByUpgradability
                    ? upgradabilityRankingReason(upgradabilityByCandidate.get(candidate)!)
                    : "'upgradability' ranking needs expansion facts (RAM slots, M.2 slots, GPU slots) for every feasible build found. Some builds lack these facts, so ranking falls back to price.");
            } else if (priority !== 'price') {
                // Contract validation guarantees the label is supported.
                const gap = rankingGapExplanation(priority as RankingPriority);
                if (gap) reasons.push(gap);
            }
        }
        reasons.push(priceRankingReason(candidate.totalBani, bestByPrice[0].totalBani, feasibleCount));
        return reasons;
    };

    const best = rankByUpgradability ? bestWithUpgradability : bestByPrice;
    const candidates = best.map(candidate => ({
        ...candidate,
        rankingReasons: rankingReasonsFor(candidate),
    }));
    if (limitReached) {
        return { status: 'limit-reached', candidates };
    }
    if (candidates.length === 0) {
        return { status: 'no-feasible-build' };
    }
    return { status: 'success', candidates };
}
