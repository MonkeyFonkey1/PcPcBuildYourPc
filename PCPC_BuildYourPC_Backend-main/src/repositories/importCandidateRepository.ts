import { createHash } from 'crypto';
import mongoose from 'mongoose';
import ImportCandidateModel, { IImportCandidate } from '../models/importCandidate';

// Owns all Mongoose access for staged import candidates. Services work with
// plain records.

export interface ImportCandidateRecord {
    _id: mongoose.Types.ObjectId;
    sourceType: 'icecat' | 'evomag' | 'csv' | 'manufacturer';
    sourceProductId: string;
    sourceUrl?: string;
    collectedAt: Date;
    componentPayload?: Record<string, any>;
    offerPayload?: Record<string, any>;
    validation: { ok: boolean; issues: string[] };
    matching: { status: string; matchedComponentIds: string[]; reasons: string[]; operatorLinked?: boolean };
    review: { state: string; reviewedBy?: string; reviewedAt?: Date; note?: string };
    sourceEvidence?: Record<string, any>;
    publishedRefs?: { componentId?: string; offerId?: string };
    payloadRevision?: string;
    unresolvedConflicts?: { field: string; existingValue: unknown; importedValue: unknown }[];
    createdAt: Date;
    updatedAt: Date;
}

export interface StageInput {
    sourceType: 'icecat' | 'evomag' | 'csv' | 'manufacturer';
    sourceProductId: string;
    sourceUrl?: string;
    collectedAt: Date;
    componentPayload?: Record<string, any>;
    offerPayload?: Record<string, any>;
    validation: { ok: boolean; issues: string[] };
    matching: { status: string; matchedComponentIds: string[]; reasons: string[] };
    sourceEvidence?: Record<string, any>;
}

// Stable hash of the reviewed content. Matching results and collected times
// change on every re-stage without changing what was reviewed; payloads and
// validation change what an approval was granted for.
function computePayloadRevision(input: StageInput): string {
    return createHash('sha256').update(JSON.stringify({
        componentPayload: input.componentPayload ?? null,
        offerPayload: input.offerPayload ?? null,
        validation: input.validation,
    })).digest('hex');
}

function toRecord(document: IImportCandidate): ImportCandidateRecord {
    return document.toObject() as unknown as ImportCandidateRecord;
}

function toLeanRecord(document: unknown): ImportCandidateRecord {
    return document as ImportCandidateRecord;
}

// Idempotent staging: repeated imports of the same source product upsert the
// same record. The payload revision binds an approval to the exact reviewed
// content: when the payloads or validation change, a previous approval is
// revoked (review returns to pending) so stale approvals cannot publish new
// data. Matching-only changes (e.g. after publication of another candidate)
// keep the review state. publishedRefs always survive for audit/retry.
export async function stageCandidate(input: StageInput): Promise<ImportCandidateRecord> {
    const payloadRevision = computePayloadRevision(input);
    const existing = await ImportCandidateModel.findOne(
        { sourceType: input.sourceType, sourceProductId: input.sourceProductId }
    ).lean();

    const revisionChanged = Boolean(existing && existing.payloadRevision && existing.payloadRevision !== payloadRevision);
    const wasApproved = existing?.review?.state === 'approved';
    const wasPublished = existing?.review?.state === 'published';

    const update: Record<string, unknown> = {
        $set: {
            sourceUrl: input.sourceUrl,
            collectedAt: input.collectedAt,
            componentPayload: input.componentPayload,
            offerPayload: input.offerPayload,
            validation: input.validation,
            matching: input.matching,
            sourceEvidence: input.sourceEvidence,
            payloadRevision,
        },
    };
    if (revisionChanged && (wasApproved || wasPublished)) {
        // The reviewed content changed: the operator must look again. Any
        // unresolved conflicts and the review metadata of the previous
        // revision are dropped with it; publishedRefs stay for audit/retry.
        update.$set = { ...(update.$set as Record<string, unknown>), 'review.state': 'pending' };
        update.$unset = {
            'review.reviewedBy': '', 'review.reviewedAt': '', 'review.note': '',
            unresolvedConflicts: '',
        };
    }

    const document = await ImportCandidateModel.findOneAndUpdate(
        { sourceType: input.sourceType, sourceProductId: input.sourceProductId },
        {
            ...update,
            // 'review.state' cannot appear in both $set and $setOnInsert; the
            // $set reset above only happens for existing documents, and new
            // documents always start pending.
            $setOnInsert: (update.$set as Record<string, unknown>)['review.state'] !== undefined
                ? { sourceType: input.sourceType, sourceProductId: input.sourceProductId }
                : {
                    sourceType: input.sourceType,
                    sourceProductId: input.sourceProductId,
                    'review.state': 'pending',
                },
        },
        { new: true, upsert: true }
    );
    return toRecord(document);
}

export async function findCandidatesNeedingReview(): Promise<ImportCandidateRecord[]> {
    const documents = await ImportCandidateModel.find({
        'review.state': 'pending',
        'validation.ok': true,
        'matching.status': { $in: ['unmatched', 'ambiguous', 'conflict', 'suggested', 'matched'] },
    })
        .sort({ collectedAt: -1 })
        .lean();
    return documents.map(toLeanRecord);
}

export async function findById(id: string): Promise<ImportCandidateRecord | null> {
    const document = await ImportCandidateModel.findById(id).lean();
    return document ? toLeanRecord(document) : null;
}

export async function findByIdTyped(id: string): Promise<IImportCandidate | null> {
    return ImportCandidateModel.findById(id);
}

export async function findApproved(): Promise<ImportCandidateRecord[]> {
    const documents = await ImportCandidateModel.find({ 'review.state': 'approved' })
        .sort({ collectedAt: 1 })
        .lean();
    return documents.map(toLeanRecord);
}

export async function countByReviewState(): Promise<Record<string, number>> {
    const grouped = await ImportCandidateModel.aggregate<{ _id: string; count: number }>([
        { $group: { _id: '$review.state', count: { $sum: 1 } } },
    ]);
    return Object.fromEntries(grouped.map(entry => [entry._id, entry.count]));
}
