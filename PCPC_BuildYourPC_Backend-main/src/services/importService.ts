import * as componentRepository from '../repositories/componentRepository';
import { ExistingComponentIdentity, matchCandidate } from '../domain/catalog/matching';
import {
    CandidateInput,
    ValidatedCandidate,
    normalizedCandidate,
} from '../domain/catalog/importCandidate';
import { mergeSpecs, mergedProvenance } from '../domain/catalog/merge';
import * as importCandidateRepository from '../repositories/importCandidateRepository';
import { ImportCandidateRecord } from '../repositories/importCandidateRepository';
import * as cachedQueryRepository from '../repositories/cachedQueryRepository';
import * as offerRepository from '../repositories/retailerOfferRepository';
import { ApplicationError } from '../errors/applicationErrors';
import { ComponentRecord } from '../domain/compatibility/componentRecord';

// Catalogue import pipeline: validated candidates → identity matching →
// staging → operator review → publication. Integrations and CLI commands
// produce CandidateInput values; nothing here fetches the network.
//
// Review rules:
// - Only candidates with valid payloads can be approved.
// - 'matched' candidates can be approved for automatic publication; every
//   other matching state stays reviewable and publishes only after the
//   operator explicitly accepts a target (or the candidate as new).
// A fetched product is never marked reviewed by fetching alone: provenance
//   stays 'unverified' until an operator approves and publishes it.

// Candidate source types map onto the component provenance enum (the model
// distinguishes csv_import; candidates use the neutral 'csv').
const PROVENANCE_SOURCE_TYPE: Record<string, string> = {
    icecat: 'icecat',
    evomag: 'evomag',
    csv: 'csv_import',
    manufacturer: 'manufacturer',
};

function toIdentity(component: ComponentRecord): ExistingComponentIdentity {
    return {
        _id: String((component as { _id?: unknown })._id ?? ''),
        type: component.type,
        brand: component.brand,
        modelName: component.modelName,
        mpn: component.mpn,
        gtin: component.gtin,
        aliases: component.aliases,
        provenance: component.provenance as ExistingComponentIdentity['provenance'],
    };
}

async function matchAgainstCatalogue(candidate: ValidatedCandidate): Promise<importCandidateRepository.StageInput> {
    if (!candidate.component) {
        return {
            sourceType: candidate.sourceType,
            sourceProductId: candidate.sourceProductId,
            sourceUrl: candidate.sourceUrl,
            collectedAt: candidate.collectedAt ?? new Date(),
            componentPayload: undefined,
            offerPayload: candidate.offer as Record<string, any> | undefined,
            validation: candidate.validation,
            matching: { status: 'unmatched', matchedComponentIds: [], reasons: ['offer-only candidate'] },
            sourceEvidence: (candidate as { sourceEvidence?: Record<string, any> }).sourceEvidence,
        };
    }

    const existing = await componentRepository.findAll();
    const matching = matchCandidate(candidate.component, existing.map(toIdentity));

    return {
        sourceType: candidate.sourceType,
        sourceProductId: candidate.sourceProductId,
        sourceUrl: candidate.sourceUrl,
        collectedAt: candidate.collectedAt ?? new Date(),
        componentPayload: candidate.component as Record<string, any>,
        offerPayload: candidate.offer as Record<string, any> | undefined,
        validation: candidate.validation,
        matching: {
            status: matching.status,
            matchedComponentIds: matching.componentIds,
            reasons: matching.reasons,
        },
        sourceEvidence: (candidate as { sourceEvidence?: Record<string, any> }).sourceEvidence,
    };
}

export interface StagingSummary {
    staged: number;
    invalid: number;
    invalidSamples: { sourceProductId?: string; issues: string[] }[];
    matchCounts: Record<string, number>;
    // The exact candidate records this batch produced, so a publish command
    // can never sweep in unrelated pending candidates.
    candidateIds: string[];
}

// Validates, matches and stages a batch of candidates. Invalid candidates are
// reported and staged as invalid (never published) so the operator can see
// what a source produced.
export async function stageCandidates(inputs: CandidateInput[]): Promise<StagingSummary> {
    const summary: StagingSummary = { staged: 0, invalid: 0, invalidSamples: [], matchCounts: {}, candidateIds: [] };

    for (const input of inputs) {
        const candidate = normalizedCandidate(input);
        const staged = await importCandidateRepository.stageCandidate(
            await matchAgainstCatalogue(candidate)
        );
        summary.candidateIds.push(String(staged._id));

        if (!staged.validation.ok) {
            summary.invalid += 1;
            if (summary.invalidSamples.length < 10) {
                summary.invalidSamples.push({
                    sourceProductId: staged.sourceProductId,
                    issues: staged.validation.issues.slice(0, 5),
                });
            }
        } else {
            summary.staged += 1;
            summary.matchCounts[staged.matching.status] =
                (summary.matchCounts[staged.matching.status] ?? 0) + 1;
        }
    }

    return summary;
}

// Re-runs matching for one staged candidate after the catalogue changed.
export async function refreshCandidateMatch(candidateId: string): Promise<ImportCandidateRecord> {
    const candidate = await importCandidateRepository.findById(candidateId);
    if (!candidate) {
        throw new ApplicationError('Candidate not found', 404);
    }
    if (!candidate.componentPayload) {
        return candidate; // offer-only candidates have no identity to match
    }

    const existing = await componentRepository.findAll();
    const matching = matchCandidate(candidate.componentPayload as never, existing.map(toIdentity));

    return importCandidateRepository.stageCandidate({
        sourceType: candidate.sourceType,
        sourceProductId: candidate.sourceProductId,
        sourceUrl: candidate.sourceUrl,
        collectedAt: candidate.collectedAt,
        componentPayload: candidate.componentPayload,
        offerPayload: candidate.offerPayload,
        validation: candidate.validation,
        matching: {
            status: matching.status,
            matchedComponentIds: matching.componentIds,
            reasons: matching.reasons,
        },
        sourceEvidence: candidate.sourceEvidence,
    });
}

export async function listCandidatesNeedingReview(): Promise<ImportCandidateRecord[]> {
    return importCandidateRepository.findCandidatesNeedingReview();
}

export async function inspectCandidate(candidateId: string): Promise<ImportCandidateRecord> {
    const candidate = await importCandidateRepository.findById(candidateId);
    if (!candidate) {
        throw new ApplicationError('Candidate not found', 404);
    }
    return candidate;
}

export interface ReviewDecision {
    operator: string;
    note?: string;
}

export async function approveCandidate(
    candidateId: string,
    decision: ReviewDecision & { linkToComponentId?: string }
): Promise<ImportCandidateRecord> {
    const candidate = await importCandidateRepository.findByIdTyped(candidateId);
    if (!candidate) {
        throw new ApplicationError('Candidate not found', 404);
    }
    if (candidate.review.state === 'published') {
        throw new ApplicationError('Candidate is already published', 409);
    }
    if (!candidate.validation.ok) {
        throw new ApplicationError('Candidate failed validation and cannot be approved', 400, {
            issues: candidate.validation.issues,
        });
    }

    // An explicit link accepts a suggested match; the linked component must
    // exist. Anything else keeps its matching state for publication.
    if (decision.linkToComponentId) {
        const target = await componentRepository.findById(decision.linkToComponentId);
        if (!target) {
            throw new ApplicationError('linkToComponentId does not exist in the catalogue', 400);
        }
        candidate.matching.status = 'matched';
        // Marks that this match exists by operator decision, not by exact
        // identity evidence; publication relies on the status alone.
        candidate.matching.operatorLinked = true;
        candidate.matching.matchedComponentIds = [decision.linkToComponentId];
        candidate.matching.reasons = [
            `operator accepted the suggestion on ${decision.operator}: linked to ${decision.linkToComponentId}`,
        ];
    }

    candidate.review = {
        state: 'approved',
        reviewedBy: decision.operator,
        reviewedAt: new Date(),
        note: decision.note,
    };
    await candidate.save();
    return candidate.toObject() as unknown as ImportCandidateRecord;
}

export async function rejectCandidate(
    candidateId: string,
    decision: ReviewDecision
): Promise<ImportCandidateRecord> {
    const candidate = await importCandidateRepository.findByIdTyped(candidateId);
    if (!candidate) {
        throw new ApplicationError('Candidate not found', 404);
    }
    if (candidate.review.state === 'published') {
        throw new ApplicationError('Candidate is already published', 409);
    }

    candidate.review = {
        state: 'rejected',
        reviewedBy: decision.operator,
        reviewedAt: new Date(),
        note: decision.note ?? 'rejected without a stated reason',
    };
    await candidate.save();
    return candidate.toObject() as unknown as ImportCandidateRecord;
}

async function ensureOffer(
    componentId: string,
    offerPayload: NonNullable<ValidatedCandidate['offer']>,
    publishedOfferId?: string
): Promise<{ offerId: string; created: boolean }> {
    // A previously published offer is refreshed directly; the retailer lookup
    // is the fallback for first publication.
    const existing = publishedOfferId
        ? await offerRepository.findById(publishedOfferId)
        : await offerRepository.findByRetailerProduct(
            offerPayload.retailer,
            offerPayload.retailerProductId
        );

    const price = { amountBani: offerPayload.priceBani, currency: 'RON' as const };
    if (existing) {
        if (String(existing.componentId) !== componentId) {
            throw new ApplicationError(
                'the source product is already linked to a different component offer',
                409
            );
        }
        await offerRepository.recordSuccessfulCheck(String(existing._id), {
            price,
            availability: offerPayload.availability,
        });
        return { offerId: String(existing._id), created: false };
    }

    const created = await offerRepository.createOffer({
        componentId,
        retailer: offerPayload.retailer,
        retailerProductId: offerPayload.retailerProductId,
        url: offerPayload.url,
        price,
        availability: offerPayload.availability,
    });
    return { offerId: String(created._id), created: true };
}

export interface PublishResult {
    candidateId: string;
    outcome: 'published-new-component' | 'merged-into-existing' | 'merged-with-conflicts' | 'offer-only' | 'failed';
    componentId?: string;
    offerId?: string;
    conflicts?: { field: string; existingValue: unknown; importedValue: unknown }[];
    error?: string;
}

// Publishes one approved candidate. Rules:
//
// - The candidate must still be valid at publication time (a re-stage may
//   have invalidated an earlier approval).
// - An existing component is only merged when the match is exact or was set
//   by an explicit operator link; suggested/ambiguous/conflict states refuse
//   to publish instead of picking the first candidate match.
// - publishedRefs anchor idempotency and partial-failure retry: a candidate
//   that already created a component never creates a second one, and a failed
//   offer write leaves the component recorded for the next attempt.
// - Conflicting specification facts are persisted on the candidate as
//   unresolved review items; the candidate stays approved (not published)
//   until the operator resolves them.
// - Failures always report outcome 'failed' with the error; partial progress
//   is visible through componentId/publishedRefs, never as success.
export async function publishCandidate(candidateId: string): Promise<PublishResult> {
    const candidate = await importCandidateRepository.findByIdTyped(candidateId);
    if (!candidate) {
        throw new ApplicationError('Candidate not found', 404);
    }
    if (candidate.review.state === 'rejected') {
        throw new ApplicationError('Candidate was rejected and cannot be published', 409);
    }
    if (candidate.review.state !== 'approved' && candidate.review.state !== 'published') {
        throw new ApplicationError('Candidate must be approved before publication', 409);
    }
    if (!candidate.validation.ok) {
        // Re-staging may have replaced the payload with invalid data after an
        // earlier approval; the approval does not carry over.
        throw new ApplicationError('Candidate is invalid and cannot be published', 400, {
            issues: candidate.validation.issues,
        });
    }

    const componentPayload = candidate.componentPayload as
        | { type: string; brand: string; modelName: string; mpn?: string; gtin?: string[]; specs: Record<string, unknown> }
        | undefined;
    const offerPayload = candidate.offerPayload as
        | { retailer: string; retailerProductId: string; url: string; priceBani: number; availability: 'in_stock' | 'out_of_stock' | 'unknown' }
        | undefined;

    const result: PublishResult = { candidateId, outcome: 'failed' };

    try {
        const exactMatch = candidate.matching.status === 'matched';
        if (componentPayload && !exactMatch && candidate.matching.matchedComponentIds.length > 0 && !candidate.publishedRefs?.componentId) {
            throw new ApplicationError(
                `matching state "${candidate.matching.status}" is not a publication decision — approve with --link-to <componentId> to publish it`,
                409
            );
        }

        let componentId = candidate.publishedRefs?.componentId
            ?? (exactMatch ? candidate.matching.matchedComponentIds[0] : undefined);
        let conflicts: PublishResult['conflicts'];

        if (componentPayload) {
            const provenance = mergedProvenance(undefined, {
                sourceType: PROVENANCE_SOURCE_TYPE[candidate.sourceType] ?? 'manual',
                sourceName: candidate.sourceType === 'icecat'
                    ? (candidate.sourceEvidence?.demoAccount ? 'Open Icecat (demo access)' : 'Open Icecat')
                    : candidate.sourceType,
                sourceUrl: candidate.sourceUrl,
                collectedAt: candidate.collectedAt,
            });

            const sourceFor = (field: string) => ({ field, importCandidateId: candidateId });
            if (componentId) {
                const existing = await componentRepository.findById(componentId);
                if (!existing) {
                    throw new ApplicationError(
                        `matched component ${componentId} no longer exists`,
                        409
                    );
                }

                // Corrections survive: mergeSpecs re-applies them over the
                // imported facts and stages conflicts for review.
                const merge = mergeSpecs(existing, componentPayload.specs);
                conflicts = merge.conflicts;
                const changedFields = Object.keys(merge.specs).filter(field =>
                    !Object.is(merge.specs[field], existing.specs[field])
                );
                const changed = new Set(changedFields);
                const existingSources = existing.provenance?.specSources ?? [];
                const specSources = [
                    ...existingSources.filter(source => !changed.has(source.field)),
                    ...changedFields.map(sourceFor),
                ];

                // Transition adapter: sourced components carry no legacy
                // price; the current RON offer price is mirrored into the
                // legacy field so existing consumers keep working. When there
                // is no usable price, the legacy field stays untouched.
                const legacyPriceMirror =
                    componentPayload.type && offerPayload
                        ? offerPayload.priceBani / 100
                        : undefined;

                await componentRepository.updateById(componentId, {
                    specs: merge.specs,
                    mpn: componentPayload.mpn ?? existing.mpn,
                    gtin: componentPayload.gtin ?? existing.gtin,
                    provenance: {
                        ...(existing.provenance ?? provenance),
                        ...(specSources.length > 0 ? { specSources } : {}),
                    },
                    ...(legacyPriceMirror !== undefined ? { price: legacyPriceMirror } : {}),
                });
                result.outcome = conflicts.length > 0 ? 'merged-with-conflicts' : 'merged-into-existing';
            } else {
                // New component: brand/modelName are required by the payload
                // validation; the legacy price field is only set when a real
                // RON offer price exists (never zero to satisfy the schema).
                const created = await componentRepository.create({
                    type: componentPayload.type,
                    brand: componentPayload.brand,
                    modelName: componentPayload.modelName,
                    mpn: componentPayload.mpn,
                    gtin: componentPayload.gtin,
                    specs: componentPayload.specs,
                    provenance: { ...provenance, specSources: Object.keys(componentPayload.specs).map(sourceFor) },
                    ...(offerPayload ? { price: offerPayload.priceBani / 100 } : {}),
                });
                componentId = String((created as { _id?: unknown })._id);
                result.outcome = 'published-new-component';
                // Persist partial progress before the offer write: a failure
                // below must not lead to a duplicate component on retry.
                candidate.publishedRefs = { ...(candidate.publishedRefs ?? {}), componentId };
                await candidate.save();
            }
        } else {
            componentId = candidate.matching.matchedComponentIds[0];
            result.outcome = 'offer-only';
        }

        let offerId: string | undefined;
        if (offerPayload && componentId) {
            const offer = await ensureOffer(componentId, offerPayload as never, candidate.publishedRefs?.offerId);
            offerId = offer.offerId;
        }

        // Publication changed the catalogue: search caches are invalidated so
        // stale results cannot shadow the new data.
        await cachedQueryRepository.invalidateByTypes(['component_search', 'compatibility_search']);

        if (conflicts && conflicts.length > 0) {
            // Conflicting facts stay unresolved: the candidate remains
            // approved for the operator's correction decision and is NOT
            // marked published.
            candidate.unresolvedConflicts = conflicts as never;
            candidate.publishedRefs = { componentId, offerId };
            await candidate.save();
            result.conflicts = conflicts;
            result.componentId = componentId;
            result.offerId = offerId;
            return result;
        }

        candidate.unresolvedConflicts = [] as never;
        candidate.review.state = 'published';
        candidate.publishedRefs = { componentId, offerId };
        await candidate.save();

        result.componentId = componentId;
        result.offerId = offerId;
        result.conflicts = conflicts;
        return result;
    } catch (error) {
        if (error instanceof ApplicationError) {
            result.error = error.message;
        } else {
            result.error = error instanceof Error ? error.message : String(error);
        }
        // Never report success alongside an error: partial progress is
        // visible through componentId/publishedRefs, the outcome is 'failed',
        // and the candidate stays approved for a safe retry.
        result.outcome = 'failed';
        return result;
    }
}

// Resolves one persisted specification conflict. 'keep' accepts the existing
// value and drops the conflict; 'import' applies the imported value and adds
// a reviewed correction so a future import cannot silently revert it. When
// the last conflict is resolved the candidate becomes published.
export async function resolveConflict(
    candidateId: string,
    field: string,
    decision: 'keep' | 'import',
    operator: string,
    note?: string
): Promise<ImportCandidateRecord> {
    const candidate = await importCandidateRepository.findByIdTyped(candidateId);
    if (!candidate) {
        throw new ApplicationError('Candidate not found', 404);
    }
    const conflicts = (candidate.unresolvedConflicts ?? []) as { field: string; existingValue: unknown; importedValue: unknown }[];
    const conflict = conflicts.find(item => item.field === field);
    if (!conflict) {
        throw new ApplicationError(`no unresolved conflict for field "${field}"`, 404);
    }
    const componentId = candidate.publishedRefs?.componentId;
    if (!componentId) {
        throw new ApplicationError('candidate has no published component to correct', 409);
    }

    if (decision === 'import') {
        const existing = await componentRepository.findById(componentId);
        if (!existing) {
            throw new ApplicationError(`component ${componentId} no longer exists`, 409);
        }
        const corrections = [
            ...((existing.provenance?.corrections as { field: string; originalValue: unknown; correctedValue: unknown }[] | undefined) ?? []),
            {
                field,
                originalValue: conflict.existingValue,
                correctedValue: conflict.importedValue,
                correctedBy: operator,
                correctedAt: new Date(),
                reason: note ?? 'import conflict resolved in favour of the imported value',
            },
        ];
        await componentRepository.updateById(componentId, {
            specs: { ...existing.specs, [field]: conflict.importedValue },
            provenance: {
                ...(existing.provenance ?? {
                    sourceType: 'manual', reviewStatus: 'unverified',
                }),
                corrections,
                specSources: [
                    ...(existing.provenance?.specSources ?? []).filter(source => source.field !== field),
                    { field, importCandidateId: candidateId },
                ],
            } as never,
        });
        await cachedQueryRepository.invalidateByTypes(['component_search', 'compatibility_search']);
    }

    candidate.unresolvedConflicts = conflicts.filter(item => item.field !== field) as never;
    if ((candidate.unresolvedConflicts as unknown[]).length === 0) {
        candidate.review.state = 'published';
        candidate.review.reviewedBy = operator;
        candidate.review.reviewedAt = new Date();
        candidate.review.note = note ?? `conflicts resolved (${decision})`;
    }
    await candidate.save();
    return candidate.toObject() as unknown as ImportCandidateRecord;
}

export async function publishAllApproved(): Promise<PublishResult[]> {
    const approved = await importCandidateRepository.findApproved();
    const results: PublishResult[] = [];
    for (const candidate of approved) {
        results.push(await publishCandidate(String(candidate._id)));
    }
    return results;
}

export async function stagingOverview(): Promise<{
    counts: Record<string, number>;
    needingReview: number;
}> {
    const counts = await importCandidateRepository.countByReviewState();
    const needingReview = (await listCandidatesNeedingReview()).length;
    return { counts, needingReview };
}
