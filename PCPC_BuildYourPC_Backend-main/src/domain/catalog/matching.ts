import { CandidateComponentPayload, MatchStatus, MatchingResult } from './importCandidate';
import { canonicalCategory } from './categorySpecs';

// Identity matching for import candidates against existing catalogue
// components. Only exact identifier evidence matches automatically:
//
// - brand + exact MPN (case-insensitive on brand, exact on MPN)
// - compatible GTIN evidence (candidate GTIN present in the component's set)
// - reviewed identifier aliases (exact string match)
//
// Model-name similarity may propose a review candidate ('suggested') but must
// never merge products. RAM kits, GPU editions and packaging variants differ
// by MPN — different MPNs are different products even when names look alike.
// A brand conflict on the same MPN is reported as a conflict: the global MPN
// index must not cause cross-brand products to be silently merged.

export interface ExistingComponentIdentity {
    _id: string;
    type?: string;
    brand?: string;
    modelName?: string;
    mpn?: string;
    gtin?: string[];
    aliases?: string[];
    provenance?: { sourceType?: string };
}

function sameBrand(a: string, b: string): boolean {
    return a.trim().toLowerCase() === b.trim().toLowerCase();
}

export function matchCandidate(
    candidate: Pick<CandidateComponentPayload, 'type' | 'brand' | 'modelName' | 'mpn' | 'gtin'>,
    existing: ExistingComponentIdentity[]
): MatchingResult {
    const reasons: string[] = [];
    const exactMatches: ExistingComponentIdentity[] = [];
    const suggestions: ExistingComponentIdentity[] = [];

    for (const component of existing) {
        // Same category is expected; cross-category candidates with equal
        // identifiers still conflict (brand+MPN is a product identity, the
        // category of an existing record may predate a correction).
        if (candidate.mpn && component.mpn) {
            if (candidate.mpn === component.mpn) {
                if (!component.brand || sameBrand(candidate.brand, component.brand)) {
                    exactMatches.push(component);
                    reasons.push(`exact brand+MPN match with ${component._id}`);
                } else {
                    return {
                        status: 'conflict',
                        componentIds: [component._id],
                        reasons: [
                            `MPN ${candidate.mpn} already exists under brand "${component.brand}" while the candidate is "${candidate.brand}" — cross-brand merge is not allowed`,
                        ],
                    };
                }
                continue;
            }
            // Different MPN: never a match, even for a similar model name.
            continue;
        }

        const componentGtins = new Set((component.gtin ?? []).map(g => g.trim()));
        const gtinHit = (candidate.gtin ?? []).find(g => componentGtins.has(g.trim()));
        if (gtinHit) {
            // A shared GTIN with contradicting brand evidence is a conflict,
            // not a match: the identifier may be mistyped or reassigned.
            if (component.brand && candidate.brand && !sameBrand(candidate.brand, component.brand)) {
                return {
                    status: 'conflict',
                    componentIds: [component._id],
                    reasons: [
                        `GTIN ${gtinHit} matches ${component._id} but the brands differ (existing "${component.brand}" vs candidate "${candidate.brand}") — operator review required`,
                    ],
                };
            }
            exactMatches.push(component);
            reasons.push(`GTIN ${gtinHit} matches ${component._id}`);
            continue;
        }

        const aliasHit = (component.aliases ?? []).find(
            alias =>
                alias.trim().toLowerCase() === candidate.mpn?.trim().toLowerCase() ||
                alias.trim().toLowerCase() === candidate.modelName.trim().toLowerCase()
        );
        if (aliasHit) {
            exactMatches.push(component);
            reasons.push(`reviewed alias "${aliasHit}" matches ${component._id}`);
            continue;
        }

        // Name similarity may suggest review, never merge.
        if (
            component.modelName &&
            component.brand &&
            sameBrand(component.brand, candidate.brand) &&
            (component.modelName.toLowerCase().includes(candidate.modelName.toLowerCase()) ||
                candidate.modelName.toLowerCase().includes(component.modelName.toLowerCase()))
        ) {
            suggestions.push(component);
        }
    }

    if (exactMatches.length === 1) {
        const component = exactMatches[0];
        const candidateCategory = canonicalCategory(candidate.type);
        if (component.type && candidateCategory && canonicalCategory(component.type) !== candidateCategory) {
            return {
                status: 'conflict',
                componentIds: [component._id],
                reasons: [
                    `identifier matches ${component._id} but categories differ (existing "${component.type}" vs candidate "${candidate.type}")`,
                ],
            };
        }
        return { status: 'matched', componentIds: [component._id], reasons };
    }

    if (exactMatches.length > 1) {
        return {
            status: 'ambiguous',
            componentIds: exactMatches.map(c => c._id),
            reasons: [...reasons, 'multiple exact identifier matches — operator review required'],
        };
    }

    if (suggestions.length > 0) {
        return {
            status: 'suggested',
            componentIds: suggestions.slice(0, 5).map(c => c._id),
            reasons: [
                'similar model name under the same brand — review candidate only, no automatic merge',
                ...suggestions.slice(0, 5).map(c => `suggested by name similarity: ${c._id} ("${c.modelName}")`),
            ],
        };
    }

    return { status: 'unmatched', componentIds: [], reasons: ['no existing component shares this identity'] };
}

export function matchStatusNeedsReview(status: MatchStatus): boolean {
    return status !== 'matched' && status !== 'suggested';
}
