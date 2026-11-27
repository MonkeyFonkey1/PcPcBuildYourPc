import Joi from 'joi';
import { Category, CANONICAL_CATEGORIES, validateSpecs } from './categorySpecs';
import { parseAmountToBani, MoneyError } from './money';

// Import-candidate contract shared by every source (Icecat, evoMAG, CSV,
// manufacturer). Integrations produce candidate input; the import service
// validates it, matches it against existing components and stores it in the
// import_candidates collection for operator review. Nothing here writes to
// MongoDB — persistence belongs to the candidate repository.

export type ImportSourceType = 'icecat' | 'evomag' | 'csv' | 'manufacturer';

export type MatchStatus = 'unmatched' | 'matched' | 'ambiguous' | 'conflict' | 'suggested';

export type ReviewState = 'pending' | 'approved' | 'rejected' | 'published';

export interface CandidateComponentPayload {
    type: Category;
    brand: string;
    modelName: string;
    mpn?: string;
    gtin?: string[];
    specs: Record<string, unknown>;
}

export interface CandidateOfferPayload {
    retailer: string;
    retailerProductId: string;
    url: string;
    priceBani: number;      // integer bani; absent price is modelled as null
    currency: 'RON';
    availability: 'in_stock' | 'out_of_stock' | 'unknown';
}

export interface CandidateInput {
    sourceType: ImportSourceType;
    sourceProductId: string;   // exact source identifier: retailer MPN, Icecat MPN, CSV key
    sourceUrl?: string;
    component?: Partial<CandidateComponentPayload>;
    offer?: Partial<CandidateOfferPayload>;
    collectedAt?: Date;
    notes?: string;
    // Sanitized source evidence (e.g. Icecat demo-account flag) kept with the
    // candidate so mapping questions stay investigable; not part of validation.
    sourceEvidence?: Record<string, unknown>;
}

export interface ValidatedCandidate extends CandidateInput {
    component?: CandidateComponentPayload;
    offer?: CandidateOfferPayload;
    validation: { ok: boolean; issues: string[] };
}

export interface MatchingResult {
    status: MatchStatus;
    componentIds: string[];
    reasons: string[];
}

export interface ReviewRecord {
    state: ReviewState;
    reviewedBy?: string;
    reviewedAt?: Date;
    note?: string;
}

const positiveBani = Joi.number()
    .integer()
    .min(1)
    .max(Number.MAX_SAFE_INTEGER)
    .messages({
        'number.integer': 'priceBani must be an integer number of bani',
        'number.min': 'priceBani must be positive (a missing price is omitted, never zero)',
        'number.max': 'priceBani exceeds the safe-integer range',
    });

const componentPayloadSchema = Joi.object({
    type: Joi.string().valid(...CANONICAL_CATEGORIES).required(),
    brand: Joi.string().trim().min(1).required(),
    modelName: Joi.string().trim().min(1).required(),
    mpn: Joi.string().trim().min(1),
    gtin: Joi.array().items(Joi.string().trim().min(1)),
    specs: Joi.object().required(),
});

const offerPayloadSchema = Joi.object({
    retailer: Joi.string().trim().min(1).required(),
    retailerProductId: Joi.string().trim().min(1).required(),
    url: Joi.string().uri({ scheme: ['http', 'https'] }).required(),
    priceBani: positiveBani.required(),
    currency: Joi.string().valid('RON').required(),
    availability: Joi.string().valid('in_stock', 'out_of_stock', 'unknown').required(),
});

const candidateInputSchema = Joi.object({
    sourceType: Joi.string().valid('icecat', 'evomag', 'csv', 'manufacturer').required(),
    sourceProductId: Joi.string().trim().min(1).required(),
    sourceUrl: Joi.string().uri({ scheme: ['http', 'https'] }),
    component: componentPayloadSchema,
    offer: offerPayloadSchema,
    collectedAt: Joi.date(),
    notes: Joi.string().max(2000),
    // Sanitized source evidence is recorded but not validated as product data.
    sourceEvidence: Joi.object(),
})
    .or('component', 'offer')
    .messages({ 'object.missing': 'a candidate must carry component data, offer data, or both' });

export interface CandidateValidationResult {
    ok: boolean;
    issues: string[];
}

// Offer price may arrive as decimal text (retailer formats); it is converted
// once through the central exact parser. Absent price stays absent.
function convertOfferPrice(input: CandidateInput): { candidate: CandidateInput; priceIssue?: string } {
    const candidate: CandidateInput = { ...input };
    const offer = candidate.offer ? ({ ...candidate.offer } as Partial<CandidateOfferPayload> & { price?: unknown }) : undefined;
    if (offer && offer.priceBani === undefined) {
        const rawPrice = offer.price;
        delete offer.price;
        if (rawPrice !== undefined && rawPrice !== null) {
            try {
                offer.priceBani = parseAmountToBani(rawPrice as string | number);
            } catch (error) {
                const reason = error instanceof MoneyError ? error.message : 'price is not a valid decimal amount';
                return { candidate, priceIssue: reason };
            }
        }
    }
    candidate.offer = offer;
    return { candidate };
}

// Category specification issues surface at staging, not at publication: a
// negative capacity or unknown form factor makes the candidate invalid here.
function categorySpecIssues(component: Partial<CandidateComponentPayload> | undefined): string[] {
    if (!component?.type || component.specs === undefined || component.specs === null) return [];
    const result = validateSpecs(component.type as Category, component.specs);
    return result.issues.map(issue => `component.specs.${issue}`);
}

// Validates one candidate at the boundary.
export function validateCandidateInput(input: CandidateInput): CandidateValidationResult {
    const { candidate, priceIssue } = convertOfferPrice(input);
    if (priceIssue) {
        return { ok: false, issues: [`offer.${priceIssue}`] };
    }

    const { error } = candidateInputSchema.validate(candidate, { abortEarly: false });
    const issues = error?.details.map(d => d.message) ?? [];
    return { ok: issues.length === 0, issues: [...issues, ...categorySpecIssues(candidate.component)] };
}

// Validates and returns a candidate with the price converted to integer bani.
export function normalizedCandidate(input: CandidateInput): ValidatedCandidate {
    const { candidate, priceIssue } = convertOfferPrice(input);
    if (priceIssue) {
        return { ...candidate, validation: { ok: false, issues: [`offer.${priceIssue}`] } } as ValidatedCandidate;
    }

    const { error } = candidateInputSchema.validate(candidate, { abortEarly: false });
    const issues = [...(error?.details.map(d => d.message) ?? []), ...categorySpecIssues(candidate.component)];
    const validation = { ok: issues.length === 0, issues };
    return { ...candidate, validation } as ValidatedCandidate;
}
