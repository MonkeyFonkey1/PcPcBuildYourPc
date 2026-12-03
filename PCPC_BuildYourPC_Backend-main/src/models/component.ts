import mongoose, { Schema, Document } from 'mongoose';
import { canonicalCategory, validateSpecs } from '../domain/catalog/categorySpecs';

// Exact-product component. One document is one product, independently of any
// retailer; prices/availability live in the retailerOffers collection.
//
// Fields kept from the legacy model (type, brand, modelName, socket, price,
// specs, timestamp) remain untouched so existing records, cache keys and
// compatibility code keep working through the Chapter 4 transition.
//
// Identity: `mpn` (manufacturer part number) plus optional GTIN/EAN values.
// Legacy records have none — they are never invented. `aliases` holds
// reviewed identifier aliases added by import/review, not name similarity.
// Unresolved matches are lifecycle status 'unresolved_match', not merges.

export type ComponentSourceType =
    | 'ai_generated'   // GPT-produced facts: always unverified
    | 'legacy'         // pre-data-model record of unknown origin
    | 'icecat'
    | 'evomag'         // Chapter 5: sourced from the evoMAG retailer integration
    | 'manufacturer'
    | 'manual'
    | 'csv_import';

export type ReviewStatus = 'unverified' | 'reviewed';

export interface SpecCorrection {
    field: string;           // dotted path inside specs, e.g. "socket"
    originalValue: unknown;  // value as imported (kept for audit)
    correctedValue: unknown; // effective value after review
    reason?: string;
    correctedAt: Date;
    correctedBy?: string;
}

// Structurally validated correction entries: field, both values and the
// correction date are mandatory (see tests). Kept in sync with the interface
// above.
const SpecCorrectionSchema: Schema = new Schema({
    field: { type: String, required: true },
    originalValue: { type: Schema.Types.Mixed, required: true },
    correctedValue: { type: Schema.Types.Mixed, required: true },
    reason: { type: String },
    correctedAt: { type: Date, required: true },
    correctedBy: { type: String },
}, { _id: false });

const SpecSourceSchema = new Schema({
    field: { type: String, required: true },
    importCandidateId: { type: String, required: true },
}, { _id: false });

export interface ComponentProvenance {
    sourceType: ComponentSourceType;
    sourceName?: string;
    sourceUrl?: string;
    collectedAt?: Date;
    reviewStatus: ReviewStatus;
    reviewedAt?: Date;
    reviewedBy?: string;
    corrections: SpecCorrection[];
    specSources?: { field: string; importCandidateId: string }[];
}

export interface ComponentLifecycle {
    status: 'active' | 'archived' | 'unresolved_match';
    archivedAt?: Date;
    archivedReason?: string;
}

export interface IComponent extends Document {
    type: string;
    brand: string;
    modelName: string;
    socket?: string;
    price: number;
    specs: Record<string, any>;
    timestamp: Date;
    mpn?: string;
    gtin?: string[];
    aliases?: string[];
    provenance?: ComponentProvenance;
    lifecycle?: ComponentLifecycle;
}

const ComponentSchema: Schema = new Schema(
    {
        type: { type: String, required: true },
        brand: { type: String, required: true },
        modelName: { type: String, required: true },
        socket: { type: String },
        price: { type: Number },
        specs: { type: Object, required: true },
        timestamp: { type: Date, default: Date.now },
        mpn: { type: String },
        gtin: { type: [String], default: undefined },
        aliases: { type: [String], default: undefined },
        provenance: {
            type: {
                sourceType: {
                    type: String,
                    enum: ['ai_generated', 'legacy', 'icecat', 'evomag', 'manufacturer', 'manual', 'csv_import'],
                    required: true,
                },
                sourceName: { type: String },
                sourceUrl: { type: String },
                collectedAt: { type: Date },
                reviewStatus: {
                    type: String,
                    enum: ['unverified', 'reviewed'],
                    required: true,
                },
                reviewedAt: { type: Date },
                reviewedBy: { type: String },
                corrections: { type: [SpecCorrectionSchema], default: undefined },
                specSources: { type: [SpecSourceSchema], default: undefined },
            },
            default: undefined,
        },
        lifecycle: {
            type: {
                status: {
                    type: String,
                    enum: ['active', 'archived', 'unresolved_match'],
                    required: true,
                },
                archivedAt: { type: Date },
                archivedReason: { type: String },
            },
            default: undefined,
        },
    },
    {
        collection: 'components',
    }
);

// Lookup support: exact identifiers (partial — absent values must not collide),
// aliases and category queries. Unique index creation on existing data is part
// of the reviewed migration, not automatic schema sync.
ComponentSchema.index({ mpn: 1 }, { unique: true, partialFilterExpression: { mpn: { $type: 'string' } } });
ComponentSchema.index({ gtin: 1 });
ComponentSchema.index({ aliases: 1 });
ComponentSchema.index({ type: 1, brand: 1 });
ComponentSchema.index({ 'provenance.reviewStatus': 1 });

// Category-specific validation on writes, as a path validator so it runs in
// validateSync, document saves and query validators alike. Legacy documents
// that are merely read back are untouched: validation applies only when the
// document is new or its specs were modified. Category changes also validate
// existing specs below. Unrecognized categories pass
// through (the category-name mapping covers the known legacy variants). Query
// updates (findByIdAndUpdate) cannot evaluate document state, so the
// component repository validates those explicitly.
ComponentSchema.path('specs').validate(function (
    this: unknown, value: unknown
): boolean {
    if (!(this instanceof mongoose.Document) || !(this.isNew || this.isModified('specs'))) return true;

    const category = canonicalCategory(String(this.get?.('type') ?? ''));
    if (!category) return true;

    return validateSpecs(category, value).ok;
}, 'specs do not satisfy the category-specific validation rules');

// A category-only document save must validate specs even though Mongoose
// does not consider the specs path modified. Queries are checked in the repository.
ComponentSchema.path('type').validate(function (
    this: unknown, value: string
): boolean {
    if (!(this instanceof mongoose.Document) || this.isNew || !this.isModified('type')) return true;
    const category = canonicalCategory(value);
    return !category || validateSpecs(category, this.get('specs')).ok;
}, 'specs do not satisfy the category-specific validation rules');

export default mongoose.model<IComponent>('Component', ComponentSchema);
