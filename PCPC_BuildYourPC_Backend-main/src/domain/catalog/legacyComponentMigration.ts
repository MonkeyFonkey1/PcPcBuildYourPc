import { canonicalCategory } from './categorySpecs';

// Pure planning for the legacy-component migration. The script in
// src/scripts applies the plan; this module is tested offline against
// representative fixtures and never touches the database.
//
// Principles:
// - Idempotent: stamped documents plan as 'already-migrated'.
// - Honest: legacy records are labelled sourceType 'legacy' and unverified —
//   their currency-unknown price stays exactly as stored, no offers are
//   created, no identifiers are invented.
// - Non-destructive: only additive fields and the documented category-name
//   mapping ('PC Case' → 'Case', 'Power Supply' → 'PSU') are proposed.

export interface LegacyComponentDoc {
    _id: unknown;
    type?: unknown;
    brand?: unknown;
    modelName?: unknown;
    price?: unknown;
    specs?: unknown;
    timestamp?: unknown;
    provenance?: unknown;
}

export interface PlannedProvenance {
    sourceType: 'legacy';
    reviewStatus: 'unverified';
    collectedAt?: Date;
    corrections: never[];
}

export type MigrationPlan =
    | { kind: 'already-migrated' }
    | {
        kind: 'stamp-provenance';
        provenance: PlannedProvenance;
        typeNormalization?: { from: string; to: string };
    }
    | { kind: 'invalid'; reasons: string[] };

export function planLegacyComponentMigration(doc: LegacyComponentDoc): MigrationPlan {
    // Any existing provenance object counts as migrated: the migration never
    // replaces provenance, so a partially stamped document (e.g. one carrying
    // source information without a sourceType) is left exactly as it is.
    if (doc.provenance && typeof doc.provenance === 'object') {
        return { kind: 'already-migrated' };
    }

    const reasons: string[] = [];
    if (typeof doc.type !== 'string' || doc.type.trim() === '') {
        reasons.push('missing or empty type');
    }
    if (typeof doc.brand !== 'string' || doc.brand.trim() === '') {
        reasons.push('missing or empty brand');
    }
    if (typeof doc.modelName !== 'string' || doc.modelName.trim() === '') {
        reasons.push('missing or empty modelName');
    }
    if (doc.specs !== undefined && (typeof doc.specs !== 'object' || doc.specs === null || Array.isArray(doc.specs))) {
        reasons.push('specs is not an object');
    }
    if (doc.price !== undefined && doc.price !== null && typeof doc.price !== 'number') {
        reasons.push('price is not a number');
    }
    if (reasons.length > 0) {
        return { kind: 'invalid', reasons };
    }

    const canonical = canonicalCategory(doc.type as string);
    const typeNormalization =
        canonical && canonical !== doc.type ? { from: doc.type as string, to: canonical } : undefined;

    const timestamp = doc.timestamp instanceof Date ? doc.timestamp : undefined;

    return {
        kind: 'stamp-provenance',
        provenance: {
            sourceType: 'legacy',
            reviewStatus: 'unverified',
            ...(timestamp ? { collectedAt: timestamp } : {}),
            corrections: [],
        },
        typeNormalization,
    };
}

export interface MigrationCounters {
    scanned: number;
    alreadyMigrated: number;
    toStamp: number;
    typeNormalizations: number;
    invalid: number;
    invalidSamples: { modelName?: string; reasons: string[] }[];
}

export function recordPlan(counters: MigrationCounters, doc: LegacyComponentDoc, plan: MigrationPlan): void {
    counters.scanned += 1;
    if (plan.kind === 'already-migrated') {
        counters.alreadyMigrated += 1;
    } else if (plan.kind === 'invalid') {
        counters.invalid += 1;
        if (counters.invalidSamples.length < 10) {
            counters.invalidSamples.push({
                modelName: typeof doc.modelName === 'string' ? doc.modelName : undefined,
                reasons: plan.reasons,
            });
        }
    } else {
        counters.toStamp += 1;
        if (plan.typeNormalization) counters.typeNormalizations += 1;
    }
}

// Duplicate-identifier precheck: unique partial indexes must not be created on
// data with conflicting values. Legacy records carry no identifiers, but the
// check guards future re-runs on mixed data.
export function findIdentifierConflicts(
    docs: { mpn?: unknown; gtin?: unknown }[]
): { mpn: Record<string, number>; gtin: Record<string, number> } {
    const mpnCounts: Record<string, number> = {};
    const gtinCounts: Record<string, number> = {};

    for (const doc of docs) {
        if (typeof doc.mpn === 'string' && doc.mpn !== '') {
            mpnCounts[doc.mpn] = (mpnCounts[doc.mpn] ?? 0) + 1;
        }
        if (Array.isArray(doc.gtin)) {
            for (const value of doc.gtin) {
                if (typeof value === 'string' && value !== '') {
                    gtinCounts[value] = (gtinCounts[value] ?? 0) + 1;
                }
            }
        }
    }

    return {
        mpn: Object.fromEntries(Object.entries(mpnCounts).filter(([, n]) => n > 1)),
        gtin: Object.fromEntries(Object.entries(gtinCounts).filter(([, n]) => n > 1)),
    };
}
