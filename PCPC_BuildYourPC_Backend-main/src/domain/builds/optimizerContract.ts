// Optimizer contract for automatic selection (Chapter 8 Stage 2, D11/D16).
//
// Pure domain: the inputs below are normalized, trusted data prepared by the
// application service — a catalogue snapshot of reviewed components, eligible
// fresh in-stock RON offers, structured requirements, a budget in integer
// bani and optional search limits. The optimizer never reads MongoDB, HTTP,
// provider data or the wall clock. The service revalidates any accepted build
// (compatibility via the shared engine, offer freshness, exact bani totals)
// before saving or returning it, per D09/D14.
//
// Outcome discrimination is part of the contract: invalid input is reported
// before any search by `validateOptimizerInput` (throwing
// `OptimizerInputError`), a completed search that found no feasible build
// returns `no-feasible-build`, and a search stopped by its limits returns
// `limit-reached`. Exhausted-with-no-solution and limit-stopped must never be
// collapsed into one result: callers need to know whether the catalogue
// cannot serve the request or whether more search effort might help.

import { ComponentRecord } from '../compatibility/componentRecord';
import { CANONICAL_CATEGORIES, canonicalCategory, Category } from '../catalog/categorySpecs';
import { isRankingPriority } from './buildRanking';

// Usable retailer offer as seen by the optimizer. Eligibility (freshness
// window, in-stock state, successful last check, RON currency) is enforced by
// the service before the call; the validation below re-checks the structural
// invariants that the search depends on.
export interface EligibleOffer {
    offerId: string;
    // Catalogue component this offer prices; must exist in the snapshot.
    componentId: string;
    price: { amountBani: number; currency: 'RON' };
    availability: 'in_stock';
}

// Structured requirements (D16). Stage 2 fixes the representation:
// - requiredCategories: canonical categories the build must contain. Multi-
//   component categories (RAM, Storage, Case Fan) require at least one
//   component of that category; quantity planning is later work (Stage 4).
// - lockedComponentIds: one mandatory component per required category at
//   most. A lock outside the requested categories is invalid.
export interface BuildRequirements {
    requiredCategories: Category[];
    lockedComponentIds?: string[];
    // Ordered Stage 4 ranking priorities (buildRanking vocabulary). Absent →
    // price-first ranking, exactly as in Stages 2–3. Budget, compatibility,
    // offer eligibility and locks stay hard constraints either way.
    rankingPriorities?: string[];
}

// Optional overrides for the bounded search defaults.
export interface OptimizerLimits {
    // Maximum number of ranked candidates to return.
    maxCandidates?: number;
    // Maximum number of partial builds the search may explore.
    maxExploredNodes?: number;
}

export interface OptimizerInput {
    // Snapshot of trusted catalogue components (D13: unresolved critical
    // specifications already excluded them from automatic selection).
    catalogue: ComponentRecord[];
    offers: EligibleOffer[];
    requirements: BuildRequirements;
    // Budget for the parts total, in integer RON bani (D02). Shipping, OS and
    // peripherals are outside this budget.
    budgetBani: number;
    limits?: OptimizerLimits;
}

// One selected part inside a candidate: which component, which offer prices
// it, and the exact integer-bani amount used for the total.
export interface SelectedComponent {
    category: Category;
    componentId: string;
    offerId: string;
    priceBani: number;
}

// A build covering every requested category within budget. `rankingReasons`
// explains its position using available evidence. `totalBani` is the exact
// sum of the selected offer prices.
export interface RankedBuildCandidate {
    components: SelectedComponent[];
    totalBani: number;
    rankingReasons: string[];
}

export type OptimizerResult =
    | { status: 'success'; candidates: RankedBuildCandidate[] }
    // The search completed without hitting a limit and no complete build
    // satisfies the requirements within budget.
    | { status: 'no-feasible-build' }
    // The search stopped at maxExploredNodes (or another limit) before it
    // could prove infeasibility. Candidates found so far may be returned, but
    // the caller must not treat their absence as proof that none exist.
    | { status: 'limit-reached'; candidates: RankedBuildCandidate[] };

// Invalid input is a caller bug or a normalization failure, not a search
// outcome: it is reported before the search with every issue found, so the
// service can fix its data preparation in one pass.
export class OptimizerInputError extends Error {
    readonly issues: string[];

    constructor(issues: string[]) {
        super(`Invalid optimizer input: ${issues.join('; ')}`);
        this.name = 'OptimizerInputError';
        this.issues = issues;
    }
}

function isSafePositiveInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isNonEmptyString(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0;
}

function isId(value: unknown): value is string {
    return isNonEmptyString(value) && value === value.trim();
}

function isCanonicalCategory(value: unknown): value is Category {
    return CANONICAL_CATEGORIES.some(category => category === value);
}

// Validates the structural invariants of OptimizerInput. Semantic feasibility
// (can any build satisfy the requirements within budget?) is search outcome,
// not validation: an empty catalogue or an impossible budget is a valid input
// that yields `no-feasible-build`.
export function validateOptimizerInput(input: OptimizerInput): void {
    const issues: string[] = [];

    if (!input || typeof input !== 'object') {
        throw new OptimizerInputError(['input must be an object']);
    }

    const catalogueById = new Map<string, Category>();
    if (!Array.isArray(input.catalogue)) {
        issues.push('catalogue must be an array of components');
    } else {
        const seenIds = new Set<string>();
        input.catalogue.forEach((component, index) => {
            const label = `catalogue[${index}]`;
            if (!component || typeof component !== 'object') {
                issues.push(`${label} must be a component object`);
                return;
            }
            if (!isNonEmptyString(component.modelName)) {
                issues.push(`${label} is missing a modelName`);
            }
            const category = typeof component.type === 'string' ? canonicalCategory(component.type) : null;
            if (!isCanonicalCategory(category)) {
                issues.push(`${label} has unknown type '${String(component.type)}'`);
            }
            const id = component._id;
            if (!isId(id)) {
                issues.push(`${label} needs a non-empty _id without surrounding whitespace`);
            } else {
                if (seenIds.has(id)) {
                    issues.push(`${label} repeats catalogue component id '${id}'`);
                }
                seenIds.add(id);
                if (isCanonicalCategory(category)) catalogueById.set(id, category);
            }
        });
    }

    if (!Array.isArray(input.offers)) {
        issues.push('offers must be an array of eligible offers');
    } else {
        const seenOfferIds = new Set<string>();
        input.offers.forEach((offer, index) => {
            const label = `offers[${index}]`;
            if (!offer || typeof offer !== 'object') {
                issues.push(`${label} must be an offer object`);
                return;
            }
            if (!isId(offer.offerId)) {
                issues.push(`${label} needs a non-empty offerId without surrounding whitespace`);
            } else {
                if (seenOfferIds.has(offer.offerId)) {
                    issues.push(`${label} repeats offer id '${offer.offerId}'`);
                }
                seenOfferIds.add(offer.offerId);
            }
            if (!isId(offer.componentId)) {
                issues.push(`${label} needs a non-empty componentId without surrounding whitespace`);
            } else if (!catalogueById.has(offer.componentId)) {
                issues.push(`${label} references unknown component '${offer.componentId}'`);
            }
            if (!offer.price || typeof offer.price !== 'object'
                || offer.price.currency !== 'RON'
                || !isSafePositiveInteger(offer.price.amountBani)) {
                issues.push(`${label} needs a positive integer RON amountBani price`);
            }
            if (offer.availability !== 'in_stock') {
                issues.push(`${label} must be in_stock; the optimizer receives only usable offers`);
            }
        });
    }

    const requirements = input.requirements;
    if (!requirements || typeof requirements !== 'object') {
        issues.push('requirements must be an object');
    } else if (!Array.isArray(requirements.requiredCategories)
        || requirements.requiredCategories.length === 0) {
        issues.push(
            'requirements.requiredCategories must be a non-empty array of canonical category names',
        );
    } else {
        const seenCategories = new Set<string>();
        requirements.requiredCategories.forEach((category, index) => {
            const canonical = canonicalCategory(category);
            if (canonical === null || canonical !== category) {
                issues.push(
                    `requirements.requiredCategories[${index}] is not a canonical category: '${String(category)}'`,
                );
            } else if (seenCategories.has(category)) {
                issues.push(`requirements.requiredCategories repeats '${category}'`);
            }
            seenCategories.add(category);
        });

        if (requirements.lockedComponentIds !== undefined
            && !Array.isArray(requirements.lockedComponentIds)) {
            issues.push('requirements.lockedComponentIds must be an array of component ids');
        } else if (Array.isArray(requirements.lockedComponentIds)) {
            const seenLocks = new Set<string>();
            const lockedCategoryCounts = new Map<string, number>();
            const lockedCategories = new Set<Category>();
            requirements.lockedComponentIds.forEach((componentId, index) => {
                const label = `requirements.lockedComponentIds[${index}]`;
                if (!isId(componentId)) {
                    issues.push(`${label} must be a catalogue component id without surrounding whitespace`);
                    return;
                }
                if (seenLocks.has(componentId)) {
                    issues.push(`${label} repeats component '${componentId}'`);
                    return;
                }
                seenLocks.add(componentId);
                const lockedCategory = catalogueById.get(componentId);
                if (lockedCategory === undefined) {
                    issues.push(`${label} locks component '${componentId}' that is not in the catalogue`);
                    return;
                }
                if (!seenCategories.has(lockedCategory)) {
                    issues.push(
                        `${label} locks a '${lockedCategory}' component but that category is not required`,
                    );
                }
                if (lockedCategories.has(lockedCategory)) {
                    issues.push(`${label} locks a second '${lockedCategory}' component; only one is supported per category`);
                }
                lockedCategories.add(lockedCategory);
            });
        }

        if (requirements.rankingPriorities !== undefined) {
            if (!Array.isArray(requirements.rankingPriorities)
                || requirements.rankingPriorities.length === 0) {
                issues.push(
                    'requirements.rankingPriorities must be a non-empty array of ranking priorities',
                );
            } else {
                const seenPriorities = new Set<string>();
                requirements.rankingPriorities.forEach((priority, index) => {
                    const label = `requirements.rankingPriorities[${index}]`;
                    if (!isRankingPriority(priority)) {
                        issues.push(`${label} is not a supported ranking priority: '${String(priority)}'`);
                    } else if (seenPriorities.has(priority)) {
                        issues.push(`${label} repeats '${priority}'`);
                    } else {
                        seenPriorities.add(priority);
                    }
                });
            }
        }
    }

    if (!isSafePositiveInteger(input.budgetBani)) {
        issues.push('budgetBani must be a positive integer number of bani');
    }

    if (input.limits !== undefined) {
        if (!input.limits || typeof input.limits !== 'object') {
            issues.push('limits must be an object');
        } else {
            const { maxCandidates, maxExploredNodes } = input.limits;
            if (maxCandidates !== undefined && !isSafePositiveInteger(maxCandidates)) {
                issues.push('limits.maxCandidates must be a positive integer');
            }
            if (maxExploredNodes !== undefined && !isSafePositiveInteger(maxExploredNodes)) {
                issues.push('limits.maxExploredNodes must be a positive integer');
            }
        }
    }

    if (issues.length > 0) {
        throw new OptimizerInputError(issues);
    }
}
