import Joi from 'joi';
import { LegacyPrice } from './money';

// Saved-build reference and snapshot contract for the new data model.
//
// A saved build must stay understandable when current prices change, offers
// disappear or components are archived. Therefore the build stores what it
// referenced and what it cost at save time; totals are never recalculated
// silently. Chapter 7 implements the workflow that writes these snapshots;
// the structures here define the storage contract.
//
// Identifiers are plain strings (hex ObjectIds at the persistence boundary) —
// this module is domain code and imports no Mongoose types.

export interface SnapshotPrice {
    amountBani: number;   // integer bani
    currency: 'RON';
}

export interface ComponentSnapshot {
    componentId: string;              // exact component referenced
    offerId?: string;                 // selected retailer offer, when applicable
    type: string;                     // display category at save time
    brand?: string;
    modelName: string;
    mpn?: string;
    price: SnapshotPrice | LegacyPrice; // RON bani for sourced offers, honest legacy amounts otherwise
}

export interface SavedBuildSnapshot {
    components: ComponentSnapshot[];
    partsTotal: SnapshotPrice | LegacyPrice | null; // shipping/assembly/OS stay outside
    savedAt: Date;
}

const snapshotPriceSchema = Joi.object({
    amountBani: Joi.number().integer().min(0).required(),
    currency: Joi.string().valid('RON').required(),
});

const legacyPriceSchema = Joi.object({
    amount: Joi.number().required(),
    currency: Joi.string().valid('unknown').required(),
});

const componentSnapshotSchema = Joi.object({
    componentId: Joi.string().required(),
    offerId: Joi.string(),
    type: Joi.string().required(),
    brand: Joi.string(),
    modelName: Joi.string().required(),
    mpn: Joi.string(),
    price: Joi.alternatives().try(snapshotPriceSchema, legacyPriceSchema).required(),
});

// Persistence validates these values without applying Joi's converted output.
// Require the actual contract types, including numbers and Date instances.
export const savedBuildSnapshotSchema = Joi.object({
    components: Joi.array().items(componentSnapshotSchema).required(),
    partsTotal: Joi.alternatives().try(
        snapshotPriceSchema,
        legacyPriceSchema,
        Joi.valid(null)
    ).required(),
    savedAt: Joi.date().required(),
}).prefs({ convert: false });

export const savedBuildSnapshotsSchema = Joi.array().items(savedBuildSnapshotSchema);
