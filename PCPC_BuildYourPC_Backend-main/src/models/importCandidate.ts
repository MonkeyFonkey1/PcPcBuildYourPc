import mongoose, { Schema, Document } from 'mongoose';

// Persistent staging/review record for import candidates. One document is one
// source product attempt; repeated imports of the same source product upsert
// the same record (idempotent staging). Candidates never leak into the
// catalogue: publication happens only through the import service after an
// explicit operator approval.

export type ImportSourceType = 'icecat' | 'evomag' | 'csv' | 'manufacturer';
export type MatchStatus = 'unmatched' | 'matched' | 'ambiguous' | 'conflict' | 'suggested';
export type ReviewState = 'pending' | 'approved' | 'rejected' | 'published';

export interface IImportCandidate extends Document {
    sourceType: ImportSourceType;
    sourceProductId: string;
    sourceUrl?: string;
    collectedAt: Date;
    componentPayload?: Record<string, any>;
    offerPayload?: Record<string, any>;
    validation: { ok: boolean; issues: string[] };
    matching: {
        status: MatchStatus;
        matchedComponentIds: string[];
        reasons: string[];
        operatorLinked?: boolean;
    };
    // Hash of the payload+validation content an approval was granted for; a
    // changed revision invalidates a previous approval.
    payloadRevision?: string;
    unresolvedConflicts?: { field: string; existingValue: unknown; importedValue: unknown }[];
    review: {
        state: ReviewState;
        reviewedBy?: string;
        reviewedAt?: Date;
        note?: string;
    };
    sourceEvidence?: {
        featureCount?: number;
        demoAccount?: boolean;
        outcomeDetail?: string;
        priceCrossCheck?: string;
    };
    publishedRefs?: { componentId?: string; offerId?: string };
    updatedAt: Date;
    createdAt: Date;
}

const ImportCandidateSchema: Schema = new Schema(
    {
        sourceType: { type: String, enum: ['icecat', 'evomag', 'csv', 'manufacturer'], required: true },
        sourceProductId: { type: String, required: true },
        sourceUrl: { type: String },
        collectedAt: { type: Date, required: true },
        componentPayload: { type: Schema.Types.Mixed },
        offerPayload: { type: Schema.Types.Mixed },
        validation: {
            ok: { type: Boolean, required: true },
            issues: { type: [String], default: [] },
        },
        matching: {
            status: { type: String, enum: ['unmatched', 'matched', 'ambiguous', 'conflict', 'suggested'], required: true },
            matchedComponentIds: { type: [String], default: [] },
            reasons: { type: [String], default: [] },
            operatorLinked: { type: Boolean },
        },
        payloadRevision: { type: String },
        unresolvedConflicts: [{ field: String, existingValue: Schema.Types.Mixed, importedValue: Schema.Types.Mixed }],
        review: {
            state: { type: String, enum: ['pending', 'approved', 'rejected', 'published'], default: 'pending' },
            reviewedBy: { type: String },
            reviewedAt: { type: Date },
            note: { type: String },
        },
        sourceEvidence: { type: Schema.Types.Mixed },
        publishedRefs: { type: Schema.Types.Mixed },
    },
    { collection: 'import_candidates', timestamps: true }
);

ImportCandidateSchema.index(
    { sourceType: 1, sourceProductId: 1 },
    { unique: true, partialFilterExpression: { sourceProductId: { $type: 'string' } } }
);
ImportCandidateSchema.index({ 'review.state': 1, 'matching.status': 1 });

export default mongoose.model<IImportCandidate>('ImportCandidate', ImportCandidateSchema);
