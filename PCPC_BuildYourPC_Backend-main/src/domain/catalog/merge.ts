// Merge rules for publishing an approved candidate onto an existing component.
//
// Principles (docs/chapters/05-import-and-review.md):
// - Approved manual corrections always win: an import must never overwrite a
//   corrected field's effective value.
// - Imported values are stored as source facts; corrected values stay applied
//   on top so imported and effective values remain distinguishable.
// - Missing imported fields never replace known values.
// - Conflicting facts (both sides known, different, not corrected) are staged
//   for review instead of being applied.
// - Review status and completeness are separate: a merged product is not
//   automatically "reviewed".
// - Legacy AI provenance is never promoted to verified source data.

export interface SpecCorrectionRecord {
    field: string;
    originalValue: unknown;
    correctedValue: unknown;
    reason?: string;
    correctedAt?: Date;
    correctedBy?: string;
}

export interface SpecSourceRecord {
    field: string;
    importCandidateId: string;
}

export interface ComponentProvenanceRecord {
    sourceType: string;
    reviewStatus: string;
    sourceName?: string;
    sourceUrl?: string;
    collectedAt?: Date;
    corrections?: SpecCorrectionRecord[];
    specSources?: SpecSourceRecord[];
}

export interface MergeConflict {
    field: string;
    existingValue: unknown;
    importedValue: unknown;
}

export interface MergeOutcome {
    specs: Record<string, unknown>;
    conflicts: MergeConflict[];
    protectedFields: string[];
}

function effectiveCorrections(provenance: ComponentProvenanceRecord | undefined): Map<string, SpecCorrectionRecord> {
    const map = new Map<string, SpecCorrectionRecord>();
    for (const correction of provenance?.corrections ?? []) {
        map.set(correction.field, correction);
    }
    return map;
}

function isMeaningful(value: unknown): boolean {
    return value !== undefined && value !== null && value !== '';
}

function valuesEqual(a: unknown, b: unknown): boolean {
    if (Array.isArray(a) && Array.isArray(b)) {
        return a.length === b.length && a.every((item, i) => valuesEqual(item, b[i]));
    }
    return a === b;
}

// Computes the merged specs for an existing component receiving imported
// specs. Pure; the caller persists through repositories.
export function mergeSpecs(
    existing: {
        specs: Record<string, unknown>;
        provenance?: ComponentProvenanceRecord;
    },
    imported: Record<string, unknown>,
    options: { existingReviewStatus?: string } = {}
): MergeOutcome {
    const corrections = effectiveCorrections(existing.provenance);
    const merged: Record<string, unknown> = { ...existing.specs };
    const conflicts: MergeConflict[] = [];
    const protectedFields: string[] = [];

    for (const [field, importedValue] of Object.entries(imported)) {
        if (!isMeaningful(importedValue)) continue; // missing never replaces known

        const correction = corrections.get(field);
        if (correction) {
            // The correction keeps its effective value and its history is
            // never mutated: originalValue records what the correction was
            // made FROM, not what later imports claim. Repeated conflicting
            // imports simply stay protected (and unapplied).
            protectedFields.push(field);
            continue;
        }

        const existingValue = merged[field];
        if (!isMeaningful(existingValue)) {
            merged[field] = importedValue;
            continue;
        }
        if (valuesEqual(existingValue, importedValue)) continue;

        // Both known and different — stage for review, keep existing.
        conflicts.push({ field, existingValue, importedValue });
    }

    return { specs: merged, conflicts, protectedFields };
}

// Post-merge review status: existing corrections/brand evidence do not make a
// product reviewed; only an explicit operator review does.
export function mergedProvenance(
    existing: ComponentProvenanceRecord | undefined,
    imported: { sourceType: string; sourceName?: string; sourceUrl?: string; collectedAt?: Date }
): ComponentProvenanceRecord {
    if (!existing) {
        return {
            sourceType: imported.sourceType,
            reviewStatus: 'unverified',
            sourceName: imported.sourceName,
            sourceUrl: imported.sourceUrl,
            collectedAt: imported.collectedAt,
            corrections: [],
        };
    }

    // Never promote legacy AI facts into verified source data: the original
    // sourceType stays for audit, the latest collection evidence is appended
    // via the import record itself.
    return {
        ...existing,
        reviewStatus: existing.reviewStatus === 'reviewed' ? 'reviewed' : 'unverified',
    };
}
