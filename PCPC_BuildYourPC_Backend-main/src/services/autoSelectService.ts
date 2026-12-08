import { getConfig } from '../config/env';
import { BadRequestError } from '../errors/applicationErrors';
import { checkBuild } from '../domain/compatibility/engine';
import { ComponentRecord } from '../domain/compatibility/componentRecord';
import { CANONICAL_CATEGORIES, canonicalCategory, Category } from '../domain/catalog/categorySpecs';
import { evaluateOfferFreshness } from '../domain/catalog/offerFreshness';
import { formatBani } from '../domain/catalog/money';
import { RankingPriority, RANKING_PRIORITIES } from '../domain/builds/buildRanking';
import * as optimizer from '../domain/builds/optimizer';
import { DEFAULT_MAX_CANDIDATES } from '../domain/builds/optimizer';

// Stable code-unit tie-breaker, matching the optimizer's candidate ordering.
function compareCodeUnitIds(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0;
}
import {
    EligibleOffer,
    OptimizerInput,
    OptimizerResult,
    RankedBuildCandidate,
} from '../domain/builds/optimizerContract';
import * as componentRepository from '../repositories/componentRepository';
import * as retailerOfferRepository from '../repositories/retailerOfferRepository';
import { RetailerOfferRecord } from '../repositories/retailerOfferRepository';

// Automatic selection workflow (Chapter 8 stage 3, D09/D11/D16).
//
// The service prepares the Stage 2 optimizer input from trusted repository
// data, runs the pure search, and independently revalidates every candidate
// (completeness, compatibility under D14/D18, offer eligibility, exact bani
// totals) before returning it. MongoDB and the wall clock stay here: the
// optimizer receives normalized snapshots and the freshness context is
// injected, so the domain stays deterministic.
//
// Searching never saves builds or creates sessions — selection and saving are
// separate workflows (saving happens later, after the user picks a candidate
// and the server revalidates it again).

// A complete PC, owned by the server; the client only sends a budget.
export const COMPLETE_PC_CATEGORIES: Category[] = [...CANONICAL_CATEGORIES];

// The server decides how much search effort and how many alternatives the
// API exposes. The optimizer's own default node allowance (25 000) stays in
// force unless overridden here.
export const SELECTION_LIMITS = { maxCandidates: DEFAULT_MAX_CANDIDATES };

// Stage 4 structured requirements. Profiles and priorities are validated
// labels bound to the signed quote; Stage 4's later prompts decide how much
// ranking evidence each priority can use. Until then the price-first ranking
// is unchanged, and an unknown or missing priority never falls back to a
// claim the catalogue cannot support.
export const SUPPORTED_PROFILES = ['gaming', 'workstation', 'office', 'home-theater'] as const;
export type UsageProfile = (typeof SUPPORTED_PROFILES)[number];

export const SUPPORTED_PRIORITIES = RANKING_PRIORITIES;
export type SelectionPriority = RankingPriority;

// Priorities a profile expresses when the client sends none. Explicit
// priorities always override these defaults. With no benchmark or noise
// evidence in the catalogue yet, 'performance' (gaming, workstation) and
// 'quietness' (home-theater) fall back to price with an explanation, so a
// profile choice alone currently leaves the ranking unchanged — the
// vocabulary and the mechanism are in place for measured evidence.
export const PROFILE_DEFAULT_PRIORITIES: Record<UsageProfile, SelectionPriority[]> = {
    gaming: ['performance', 'price'],
    workstation: ['performance', 'price'],
    office: ['price'],
    'home-theater': ['quietness', 'price'],
};

export interface SelectionRequirements {
    profile?: UsageProfile;
    priorities?: SelectionPriority[];
    // Catalogue components that must appear in the build. In this new-build
    // flow locked parts still count toward the budget.
    lockedComponentIds?: string[];
}

function isNonEmptyTrimmed(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0 && value === value.trim();
}

// Locks are rejected before the search when they can never be honoured:
// unknown catalogue ids and parts excluded from automatic selection are
// invalid requests; two locks for the same category contradict the one-part-
// per-category rule. A valid lock that merely cannot be financed is not
// rejected here — it surfaces as no-feasible-build with an explanation.
function rejectInvalidLocks(lockedComponentIds: string[], catalogueRecords: ComponentRecord[]): void {
    const byId = new Map(catalogueRecords.map(record => [String(record._id), record]));
    const issues: string[] = [];
    for (const componentId of lockedComponentIds) {
        const component = byId.get(componentId);
        if (!component) {
            issues.push(`the locked component '${componentId}' is not in the catalogue`);
        } else if (!isSelectableComponent(component)) {
            issues.push(
                `the locked component '${componentId}' (${component.modelName}) is not eligible for automatic selection`,
            );
        }
    }
    issues.push(...findConflictingLocks(lockedComponentIds, catalogueRecords));
    if (issues.length > 0) {
        throw new BadRequestError('Invalid locked parts', { reasons: issues });
    }
}

// Structural validation of client-supplied requirements. Catalogue-dependent
// lock checks (existence, eligibility, offers) happen after the records are
// loaded. Throws BadRequestError with every issue found.
export function validateSelectionRequirements(requirements: SelectionRequirements | undefined): void {
    if (requirements === undefined) return;
    if (!requirements || typeof requirements !== 'object' || Array.isArray(requirements)) {
        throw new BadRequestError('requirements must be an object');
    }
    const issues: string[] = [];

    if (requirements.profile !== undefined
        && !SUPPORTED_PROFILES.includes(requirements.profile)) {
        issues.push(
            `profile '${String(requirements.profile)}' is not supported; supported profiles: ${SUPPORTED_PROFILES.join(', ')}`,
        );
    }

    if (requirements.priorities !== undefined) {
        if (!Array.isArray(requirements.priorities)) {
            issues.push('requirements.priorities must be an array of supported priorities');
        } else {
            const seen = new Set<string>();
            for (const priority of requirements.priorities) {
                if (!SUPPORTED_PRIORITIES.includes(priority)) {
                    issues.push(
                        `priority '${String(priority)}' is not supported; supported priorities: ${SUPPORTED_PRIORITIES.join(', ')}`,
                    );
                } else if (seen.has(priority)) {
                    issues.push(`requirements.priorities repeats '${priority}'`);
                } else {
                    seen.add(priority);
                }
            }
        }
    }

    if (requirements.lockedComponentIds !== undefined) {
        if (!Array.isArray(requirements.lockedComponentIds)) {
            issues.push('requirements.lockedComponentIds must be an array of catalogue component ids');
        } else {
            const seen = new Set<string>();
            for (const componentId of requirements.lockedComponentIds) {
                if (!isNonEmptyTrimmed(componentId)) {
                    issues.push('requirements.lockedComponentIds entries must be non-empty component ids');
                } else if (seen.has(componentId)) {
                    issues.push(`requirements.lockedComponentIds repeats component '${componentId}'`);
                } else {
                    seen.add(componentId);
                }
            }
        }
    }

    if (issues.length > 0) {
        throw new BadRequestError('Invalid selection requirements', { reasons: issues });
    }
}

// Two locks for the same category can never both be installed (one part per
// category), so they conflict by construction.
export function findConflictingLocks(
    lockedComponentIds: string[],
    catalogueRecords: ComponentRecord[],
): string[] {
    const byId = new Map(catalogueRecords.map(record => [String(record._id), record]));
    const categoryOf = new Map<string, Category>();
    for (const componentId of lockedComponentIds) {
        const component = byId.get(componentId);
        if (component) {
            const category = canonicalCategory(component.type);
            if (category) categoryOf.set(componentId, category);
        }
    }
    const issues: string[] = [];
    const perCategory = new Map<Category, string>();
    for (const [componentId, category] of categoryOf.entries()) {
        const existing = perCategory.get(category);
        if (existing !== undefined) {
            issues.push(
                `the locked components '${existing}' and '${componentId}' are both '${category}' parts; the build takes one part per category`,
            );
        } else {
            perCategory.set(category, componentId);
        }
    }
    return issues;
}

export function isSelectableComponent(component: ComponentRecord): boolean {
    const category = canonicalCategory(component.type);
    const provenance = component.provenance;
    if (!category || !COMPLETE_PC_CATEGORIES.includes(category)
        || (component.lifecycle && component.lifecycle.status !== 'active')
        || !provenance || ['ai_generated', 'chatgpt'].includes(provenance.sourceType)) {
        return false;
    }
    if (provenance.reviewStatus === 'reviewed') return true;

    // Imported facts can be reviewed individually while the overall component
    // still carries its original trust label.
    const fields = Object.keys(component.specs);
    const sourcedFields = new Set([
        ...(provenance.specSources ?? []).map(source => source.field),
        ...(provenance.corrections ?? []).map(correction => correction.field),
    ]);
    return fields.length > 0 && fields.every(field => sourcedFields.has(field));
}

export interface AutomaticSelectionRequest {
    // Parts budget in integer RON bani (D02).
    budgetBani: number;
    // Optional Stage 4 requirements: a usage profile, ranking priorities and
    // optional locked catalogue parts. Budget-only requests omit it and keep
    // the existing price-first ranking.
    requirements?: SelectionRequirements;
}

export interface AutomaticSelectionCandidate {
    components: {
        category: Category;
        componentId: string;
        // Display fields resolved from the trusted catalogue and the eligible
        // offer; the references stay authoritative.
        modelName: string;
        retailer?: string;
        offerId: string;
        priceBani: number;
    }[];
    totalBani: number;
    rankingReasons: string[];
}

export type AutomaticSelectionResult =
    | { status: 'success'; candidates: AutomaticSelectionCandidate[] }
    // The search completed without hitting a limit and nothing satisfies the
    // complete-PC requirements within budget. When locked parts caused (or
    // contributed to) the infeasibility, `reasons` explains that; it is
    // absent for plain budget/catalogue infeasibility.
    | { status: 'no-feasible-build'; reasons?: string[] }
    // The search stopped at the node allowance; valid candidates found before
    // the limit are still returned, described as the best found so far —
    // never as proof that no better build exists.
    | { status: 'limit-reached'; candidates: AutomaticSelectionCandidate[]; message: string };

export interface PreparedSelection {
    input: OptimizerInput;
    // Eligible offers by id, for independent eligibility re-checks.
    offersById: Map<string, RetailerOfferRecord>;
    componentsById: Map<string, ComponentRecord>;
    freshnessContext: { now: Date; maxAgeMs: number };
    // Locked component ids, mirrored into the input requirements.
    lockedComponentIds: string[];
    // Effective ranking priorities: explicit ones, else the profile default,
    // else none (price-first). Mirrored into the input requirements.
    rankingPriorities: SelectionPriority[];
}

// Pure: repository records in, optimizer input out. Ineligible offers (wrong
// currency, non-positive/absent price, out of stock, stale or failed
// collection) are excluded here; the optimizer only ever sees usable offers.
export function prepareOptimizerInput(
    catalogueRecords: ComponentRecord[],
    offerRecords: RetailerOfferRecord[],
    context: {
        budgetBani: number;
        now: Date;
        freshnessHours: number;
        lockedComponentIds?: string[];
        rankingPriorities?: SelectionPriority[];
    },
): PreparedSelection {
    const maxAgeMs = context.freshnessHours * 3600000;
    const componentsById = new Map<string, ComponentRecord>();
    const catalogue: ComponentRecord[] = catalogueRecords.filter(isSelectableComponent).map(record => {
        const normalized: ComponentRecord = { ...record, _id: String(record._id) };
        componentsById.set(String(record._id), normalized);
        return normalized;
    });

    const offersById = new Map<string, RetailerOfferRecord>();
    const eligibleOffers: EligibleOffer[] = [];
    for (const offer of offerRecords) {
        const componentId = String(offer.componentId);
        if (!componentsById.has(componentId)) continue;
        const offerId = String(offer._id);
        const price = offer.price;
        if (!price || price.currency !== 'RON'
            || !Number.isSafeInteger(price.amountBani) || price.amountBani <= 0) {
            continue;
        }
        if (offer.availability !== 'in_stock') continue;
        if (!evaluateOfferFreshness(offer, maxAgeMs, context.now).fresh) continue;

        offersById.set(offerId, offer);
        eligibleOffers.push({
            offerId,
            componentId,
            price: { amountBani: price.amountBani, currency: 'RON' },
            availability: 'in_stock',
        });
    }

    const lockedComponentIds = context.lockedComponentIds ?? [];
    const rankingPriorities = context.rankingPriorities ?? [];
    const input: OptimizerInput = {
        catalogue,
        offers: eligibleOffers,
        requirements: {
            requiredCategories: COMPLETE_PC_CATEGORIES,
            ...(lockedComponentIds.length > 0 ? { lockedComponentIds } : {}),
            ...(rankingPriorities.length > 0 ? { rankingPriorities } : {}),
        },
        budgetBani: context.budgetBani,
        limits: SELECTION_LIMITS,
    };
    return {
        input,
        offersById,
        componentsById,
        freshnessContext: { now: context.now, maxAgeMs },
        lockedComponentIds,
        rankingPriorities,
    };
}

// One candidate is acceptable only when every independent check passes:
// complete (exactly one part per server-owned category), priced by eligible
// fresh in-stock RON offers at the exact recorded amounts, compatible under
// D14/D18, and an exact integer-bani total within budget.
function candidateDefect(
    prepared: PreparedSelection,
    candidate: RankedBuildCandidate,
    budgetBani: number,
): string | null {
    const { offersById, componentsById, freshnessContext } = prepared;

    const categories = candidate.components.map(part => part.category);
    const uniqueCategories = new Set(categories);
    if (categories.length !== COMPLETE_PC_CATEGORIES.length
        || uniqueCategories.size !== categories.length
        || !COMPLETE_PC_CATEGORIES.every(category => uniqueCategories.has(category))) {
        return 'candidate does not cover exactly one part per required category';
    }

    // Locked parts must appear in every candidate, independently of the
    // optimizer's own enforcement.
    const candidateComponentIds = new Set(candidate.components.map(part => part.componentId));
    for (const lockedId of prepared.lockedComponentIds) {
        if (!candidateComponentIds.has(lockedId)) {
            return `candidate does not respect the locked part '${lockedId}'`;
        }
    }

    let totalBani = 0;
    for (const part of candidate.components) {
        const offer = offersById.get(part.offerId);
        if (!offer) return `offer '${part.offerId}' is not eligible`;
        if (String(offer.componentId) !== part.componentId) {
            return `offer '${part.offerId}' prices a different component`;
        }
        if (offer.availability !== 'in_stock'
            || !offer.price
            || offer.price.currency !== 'RON'
            || offer.price.amountBani !== part.priceBani
            || !evaluateOfferFreshness(offer, freshnessContext.maxAgeMs, freshnessContext.now).fresh) {
            return `offer '${part.offerId}' is no longer eligible`;
        }
        const component = componentsById.get(part.componentId);
        if (!component) return `component '${part.componentId}' is not in the catalogue`;
        if (canonicalCategory(component.type) !== part.category) return 'candidate has a mismatched category';
        totalBani += part.priceBani;
    }

    if (!Number.isSafeInteger(totalBani) || totalBani !== candidate.totalBani) {
        return 'candidate total does not match the exact sum of its offer prices';
    }
    if (totalBani > budgetBani) return 'candidate exceeds the budget';

    const records = candidate.components
        .map(part => componentsById.get(part.componentId)!)
        .filter(Boolean);
    const { results } = checkBuild(records);
    const blocking = results.find(result =>
        result.status === 'incompatible'
        || (result.status === 'unknown' && result.blocking)
    );
    if (blocking) return `compatibility check failed: ${blocking.explanation}`;

    return null;
}

// Pure: the optimizer result in, the response out. Invalid candidates are
// dropped before returning; an exhausted search (or one whose candidates all
// fail revalidation) reports no-feasible-build, while a limit-stopped search
// keeps the candidates that survived — their absence is never presented as
// proof that none exist.
export function revalidateResult(
    prepared: PreparedSelection,
    result: OptimizerResult,
    budgetBani: number,
): AutomaticSelectionResult {
    if (result.status === 'no-feasible-build') {
        return { status: 'no-feasible-build' };
    }

    const candidates = result.candidates
        .map(candidate => ({ candidate, defect: candidateDefect(prepared, candidate, budgetBani) }))
        .filter(entry => entry.defect === null)
        .map(entry => ({
            ...entry.candidate,
            components: entry.candidate.components.map(part => ({
                ...part,
                modelName: prepared.componentsById.get(part.componentId)?.modelName ?? '',
                ...(prepared.offersById.get(part.offerId)?.retailer !== undefined
                    ? { retailer: prepared.offersById.get(part.offerId)!.retailer }
                    : {}),
            })),
        }));

    if (result.status === 'limit-reached') {
        const ranking = prepared.rankingPriorities.length > 0
            ? prepared.rankingPriorities.join(' → ')
            : 'price';
        return {
            status: 'limit-reached',
            candidates,
            message: `The search stopped at its exploration limit: these are the best builds found so far, ranked by ${ranking}, not a proof that no better build exists.`,
        };
    }
    if (candidates.length === 0) {
        return { status: 'no-feasible-build' };
    }
    return { status: 'success', candidates };
}

// Stage 4 prompt 3: preview of alternatives for one part of a quoted
// candidate. Pure read workflow: nothing is written, no saved build is
// touched, and each valid alternative comes back with the projected part
// references so the controller can sign a fresh quote for it.
export interface SwapPreviewInput {
    // The decoded server-signed quote. Structurally identical to the save
    // input; the controller guarantees authenticity before calling.
    sessionId: string;
    buildId: string;
    createSession: boolean;
    budgetBani: number;
    requirements?: {
        profile?: string;
        priorities?: string[];
        lockedComponentIds?: string[];
    };
    components: { componentId: string; offerId: string; priceBani: number }[];
}

export interface SwapAlternative {
    category: Category;
    componentId: string;
    modelName: string;
    offerId: string;
    retailer?: string;
    priceBani: number;
    // Against the replaced part's current eligible offer, in integer bani
    // (negative = cheaper than the current reference).
    priceDifferenceBani: number;
    newTotalBani: number;
    // Projected part references the controller signs into the new quote.
    components: { componentId: string; offerId: string; priceBani: number }[];
}

export interface ExcludedSwap {
    componentId: string;
    modelName: string;
    reason: string;
}

export type SwapPreviewResult = {
    status: 'success';
    sessionId: string;
    buildId: string;
    category: Category;
    reference: { componentId: string; modelName: string; offerId: string; currentPriceBani: number };
    // Present when the reference offer's current eligible price differs from
    // the price recorded in the quote; differences are computed against the
    // current price.
    referencePriceChanged?: { expectedPriceBani: number; currentPriceBani: number; message: string };
    alternatives: SwapAlternative[];
    excluded: ExcludedSwap[];
};

function isEligiblePricedOffer(offer: RetailerOfferRecord, maxAgeMs: number, now: Date): boolean {
    return offer.availability === 'in_stock'
        && !!offer.price
        && offer.price.currency === 'RON'
        && Number.isSafeInteger(offer.price.amountBani)
        && offer.price.amountBani > 0
        && evaluateOfferFreshness(offer, maxAgeMs, now).fresh;
}

function rejectSwapPreview(reasons: string[]): never {
    throw new BadRequestError('This build quote can no longer be previewed. Search for builds again.', { reasons });
}

export async function previewSwaps(
    input: SwapPreviewInput,
    category: Category,
    options: { now?: Date } = {},
): Promise<SwapPreviewResult> {
    if (!COMPLETE_PC_CATEGORIES.includes(category)) {
        throw new BadRequestError(`category must be one of: ${COMPLETE_PC_CATEGORIES.join(', ')}`);
    }
    const reasons: string[] = [];
    if (!input || !Number.isSafeInteger(input.budgetBani) || input.budgetBani <= 0) {
        reasons.push('budgetBani must be a positive integer number of bani');
    }
    const references = input?.components;
    if (!Array.isArray(references) || references.length !== COMPLETE_PC_CATEGORIES.length) {
        reasons.push('the quoted build must contain one component per required category');
    }
    if (reasons.length > 0) rejectSwapPreview(reasons);

    const now = options.now ?? new Date();
    const maxAgeMs = getConfig().offerFreshnessHours * 60 * 60 * 1000;

    const [catalogueRecords, offerRecords] = await Promise.all([
        componentRepository.findAll(),
        retailerOfferRepository.findAll(),
    ]);
    const componentById = new Map(catalogueRecords.map(record => [String(record._id), record]));
    const offersById = new Map(offerRecords.map(record => [String(record._id), record]));

    // The quoted build is the baseline: every part reloaded and re-checked,
    // never trusted from the quote.
    const loadedParts: {
        componentId: string;
        offerId: string;
        quotedPriceBani: number;
        currentPriceBani: number;
        component: ComponentRecord;
        offer: RetailerOfferRecord;
    }[] = [];
    const seenComponentIds = new Set<string>();
    for (const [index, reference] of references!.entries()) {
        const label = `components[${index}]`;
        if (!reference || typeof reference !== 'object'
            || !isNonEmptyTrimmed(reference.componentId) || !isNonEmptyTrimmed(reference.offerId)
            || !Number.isSafeInteger(reference.priceBani) || reference.priceBani <= 0) {
            reasons.push(`${label} needs valid component, offer and price references`);
            continue;
        }
        if (seenComponentIds.has(reference.componentId)) {
            reasons.push(`${label} repeats component '${reference.componentId}'`);
            continue;
        }
        seenComponentIds.add(reference.componentId);

        const component = componentById.get(reference.componentId);
        if (!component) {
            reasons.push(`${label}: component '${reference.componentId}' is not in the catalogue`);
            continue;
        }
        if (!isSelectableComponent(component)) {
            reasons.push(`${component.modelName} is no longer eligible for automatic selection`);
            continue;
        }
        const offer = offersById.get(reference.offerId);
        if (!offer || String(offer.componentId) !== reference.componentId) {
            reasons.push(`${label}: offer '${reference.offerId}' does not belong to component '${reference.componentId}'`);
            continue;
        }
        if (!isEligiblePricedOffer(offer, maxAgeMs, now)) {
            reasons.push(`offer '${reference.offerId}' for ${component.modelName} is no longer eligible (in stock, fresh, priced in RON)`);
            continue;
        }
        loadedParts.push({
            componentId: reference.componentId,
            offerId: reference.offerId,
            quotedPriceBani: reference.priceBani,
            currentPriceBani: offer.price!.amountBani,
            component,
            offer,
        });
    }

    if (reasons.length === 0) {
        const categories = loadedParts.map(part => canonicalCategory(part.component.type));
        if (categories.some(entry => entry === null || !COMPLETE_PC_CATEGORIES.includes(entry))) {
            reasons.push('the quoted build contains an unexpected category');
        } else if (new Set(categories).size !== categories.length) {
            reasons.push('the quoted build contains more than one part for the same category');
        }
    }
    if (reasons.length > 0) rejectSwapPreview(reasons);

    const referencePart = loadedParts.find(part => canonicalCategory(part.component.type) === category)!;
    for (const lockedId of input.requirements?.lockedComponentIds ?? []) {
        if (lockedId === referencePart.componentId) {
            rejectSwapPreview([
                `the locked part '${referencePart.component.modelName}' (${referencePart.componentId}) cannot be replaced`,
            ]);
        }
    }

    // Cheapest eligible offer per alternative component, from the same
    // eligibility rules the search uses.
    const cheapestEligibleByComponent = new Map<string, RetailerOfferRecord>();
    for (const offer of offerRecords) {
        const componentId = String(offer.componentId);
        if (!componentById.has(componentId)) continue;
        if (!isEligiblePricedOffer(offer, maxAgeMs, now)) continue;
        const current = cheapestEligibleByComponent.get(componentId);
        if (!current || offer.price!.amountBani < current.price!.amountBani) {
            cheapestEligibleByComponent.set(componentId, offer);
        }
    }

    const alternatives: SwapAlternative[] = [];
    const excluded: ExcludedSwap[] = [];
    const otherParts = loadedParts.filter(part => part !== referencePart);
    const baselineTotalBani = otherParts.reduce((total, part) => total + part.currentPriceBani, 0);
    const lockedIds = new Set(input.requirements?.lockedComponentIds ?? []);

    for (const record of catalogueRecords) {
        const componentId = String(record._id);
        if (canonicalCategory(record.type) !== category || componentId === referencePart.componentId) {
            continue;
        }
        const offer = cheapestEligibleByComponent.get(componentId);
        if (!offer || !isSelectableComponent(record)) {
            excluded.push({
                componentId,
                modelName: record.modelName,
                reason: isSelectableComponent(record)
                    ? 'no eligible offer (in stock, fresh, priced in RON)'
                    : 'not eligible for automatic selection',
            });
            continue;
        }

        const priceBani = offer.price!.amountBani;
        const projectedComponentIds = new Set([
            ...otherParts.map(part => part.componentId),
            componentId,
        ]);
        for (const lockedId of lockedIds) {
            if (!projectedComponentIds.has(lockedId)) {
                excluded.push({
                    componentId,
                    modelName: record.modelName,
                    reason: `the projected build would violate the locked part '${lockedId}'`,
                });
            }
        }
        if (excluded.some(entry => entry.componentId === componentId)) continue;

        const newTotalBani = baselineTotalBani + priceBani;
        const projectedRecords = [
            ...otherParts.map(part => part.component),
            record,
        ];
        const { results } = checkBuild(projectedRecords);
        const blocking = results.find(result =>
            result.status === 'incompatible'
            || (result.status === 'unknown' && result.blocking));
        if (blocking) {
            excluded.push({
                componentId,
                modelName: record.modelName,
                reason: `incompatible projected build: ${blocking.explanation}`,
            });
            continue;
        }
        if (newTotalBani > input.budgetBani) {
            excluded.push({
                componentId,
                modelName: record.modelName,
                reason: `the projected total ${formatBani(newTotalBani)} RON exceeds the original budget of ${formatBani(input.budgetBani)} RON`,
            });
            continue;
        }

        alternatives.push({
            category,
            componentId,
            modelName: record.modelName,
            offerId: String(offer._id),
            ...(offer.retailer !== undefined ? { retailer: offer.retailer } : {}),
            priceBani,
            priceDifferenceBani: priceBani - referencePart.currentPriceBani,
            newTotalBani,
            components: [
                ...otherParts.map(part => ({
                    componentId: part.componentId,
                    offerId: part.offerId,
                    priceBani: part.currentPriceBani,
                })),
                { componentId, offerId: String(offer._id), priceBani },
            ],
        });
    }

    alternatives.sort((a, b) => {
        if (a.priceDifferenceBani !== b.priceDifferenceBani) {
            return a.priceDifferenceBani - b.priceDifferenceBani;
        }
        return compareCodeUnitIds(a.componentId, b.componentId);
    });
    excluded.sort((a, b) => compareCodeUnitIds(a.componentId, b.componentId));

    const referencePriceChanged = referencePart.currentPriceBani !== referencePart.quotedPriceBani
        ? {
            expectedPriceBani: referencePart.quotedPriceBani,
            currentPriceBani: referencePart.currentPriceBani,
            message: `The price of ${referencePart.component.modelName} changed since the recommendation; differences and totals use the current price.`,
        }
        : undefined;

    return {
        status: 'success',
        sessionId: input.sessionId,
        buildId: input.buildId,
        category,
        reference: {
            componentId: referencePart.componentId,
            modelName: referencePart.component.modelName,
            offerId: referencePart.offerId,
            currentPriceBani: referencePart.currentPriceBani,
        },
        ...(referencePriceChanged ? { referencePriceChanged } : {}),
        alternatives,
        excluded,
    };
}

export async function runAutomaticSelection(
    request: AutomaticSelectionRequest,
    options: { now?: Date } = {},
): Promise<AutomaticSelectionResult> {
    if (!request || !Number.isSafeInteger(request.budgetBani) || request.budgetBani <= 0) {
        throw new BadRequestError('budgetBani must be a positive integer number of bani');
    }
    validateSelectionRequirements(request.requirements);
    const lockedComponentIds = request.requirements?.lockedComponentIds ?? [];
    const rankingPriorities = request.requirements?.priorities
        ?? (request.requirements?.profile
            ? PROFILE_DEFAULT_PRIORITIES[request.requirements.profile]
            : undefined);

    const now = options.now ?? new Date();
    const { offerFreshnessHours } = getConfig();

    const [catalogueRecords, offerRecords] = await Promise.all([
        componentRepository.findAll(),
        retailerOfferRepository.findAll(),
    ]);

    if (lockedComponentIds.length > 0) {
        rejectInvalidLocks(lockedComponentIds, catalogueRecords);
    }

    const prepared = prepareOptimizerInput(catalogueRecords, offerRecords, {
        budgetBani: request.budgetBani,
        now,
        freshnessHours: offerFreshnessHours,
        lockedComponentIds,
        rankingPriorities,
    });

    const result = optimizer.findCandidates(prepared.input);
    const selection = revalidateResult(prepared, result, request.budgetBani);
    if (selection.status === 'no-feasible-build' && lockedComponentIds.length > 0) {
        return explainLockInfeasibility(prepared, request.budgetBani);
    }
    return selection;
}

// A completed search that found nothing while locks were present only counts
// as lock-caused when the same search without the locks succeeds; otherwise
// the budget/catalogue alone already made the request infeasible. A lock
// whose category has no eligible offer at all is reported on its own.
function explainLockInfeasibility(
    prepared: PreparedSelection,
    budgetBani: number,
): AutomaticSelectionResult {
    const lockFreeInput: OptimizerInput = {
        ...prepared.input,
        requirements: { requiredCategories: COMPLETE_PC_CATEGORIES },
    };
    const lockFree = optimizer.findCandidates(lockFreeInput);
    if (lockFree.status !== 'success') {
        return { status: 'no-feasible-build' };
    }

    const eligibleByComponent = new Map<string, number>();
    for (const offer of prepared.offersById.values()) {
        const componentId = String(offer.componentId);
        eligibleByComponent.set(componentId, (eligibleByComponent.get(componentId) ?? 0) + 1);
    }
    const reasons: string[] = [];
    for (const lockedId of prepared.lockedComponentIds) {
        const modelName = prepared.componentsById.get(lockedId)?.modelName ?? lockedId;
        const eligibleOffers = eligibleByComponent.get(lockedId) ?? 0;
        if (eligibleOffers === 0) {
            reasons.push(
                `the locked part '${modelName}' (${lockedId}) has no eligible offer: none of its offers is in stock, fresh and priced in RON`,
            );
        } else {
            reasons.push(
                `no feasible build within the budget of ${formatBani(budgetBani)} RON includes the locked part '${modelName}' (${lockedId}); the search found builds without it, but adding it exceeds the budget`,
            );
        }
    }
    return { status: 'no-feasible-build', reasons };
}
