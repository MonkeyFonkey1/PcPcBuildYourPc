import mongoose, { Schema, Document } from 'mongoose';

// Retailer offer for one exact component. Price and availability belong here,
// never on the component. One component may have many offers.
//
// Collection-outcome rules (documented in docs/chapters/04-data-model.md):
// - A failed/blocked/invalid attempt updates only the attempt fields
//   (lastAttemptAt, lastOutcome, lastOutcomeDetail). It must never replace a
//   known price with zero, advance lastSuccessfulCheckAt, or flip a known
//   availability to unknown.
// - A successful check that finds the product out of stock is a 'success'
//   outcome: availability becomes 'out_of_stock' while any known price and
//   the last-successful-check timestamp are still refreshed.
// - 'unavailable' as an outcome means the product page/dispatch could not be
//   resolved at all — distinct from an in-stock check.

export type Availability = 'in_stock' | 'out_of_stock' | 'unknown';

export type CollectionOutcome =
    | 'success'      // page retrieved and parsed; price/availability refreshed
    | 'unavailable'  // product could not be resolved (gone, renamed, 404)
    | 'blocked'      // source refused or rate-limited the collection attempt
    | 'failed'       // network/parsing error on our side
    | 'invalid';     // retrieved data failed validation

// Field is `collectionState` (not `collection`) because Document.collection is
// a reserved Mongoose property.
export interface IOfferCollectionState {
    lastSuccessfulCheckAt?: Date;
    lastAttemptAt?: Date;
    lastOutcome?: CollectionOutcome;
    lastOutcomeDetail?: string;
}

export interface IRetailerOffer extends Document {
    componentId: mongoose.Types.ObjectId;
    retailer: string;            // slug, e.g. 'evomag'
    retailerProductId: string;   // the retailer's own product identifier
    url?: string;
    price?: {
        amountBani: number;      // integer bani; 829.99 RON = 82999
        currency: 'RON';
    };
    availability: Availability;
    collectionState: IOfferCollectionState;
    createdAt: Date;
    updatedAt: Date;
}

const RetailerOfferSchema: Schema = new Schema(
    {
        componentId: { type: Schema.Types.ObjectId, ref: 'Component', required: true },
        retailer: { type: String, required: true },
        retailerProductId: { type: String, required: true },
        url: { type: String },
        price: {
            type: {
                amountBani: {
                    type: Number,
                    required: true,
                    min: [0, 'amountBani must be non-negative'],
                    validate: {
                        // Fractional values, Infinity and unsafe integers are
                        // rejected at the storage boundary, not just in the
                        // money module.
                        validator: (value: number) =>
                            Number.isInteger(value) &&
                            Math.abs(value) <= Number.MAX_SAFE_INTEGER,
                        message: 'amountBani must be an integer number of bani within the safe-integer range',
                    },
                },
                currency: { type: String, enum: ['RON'], required: true },
            },
            default: undefined,
        },
        availability: {
            type: String,
            enum: ['in_stock', 'out_of_stock', 'unknown'],
            default: 'unknown',
        },
        collectionState: {
            type: {
                lastSuccessfulCheckAt: { type: Date },
                lastAttemptAt: { type: Date },
                lastOutcome: {
                    type: String,
                    enum: ['success', 'unavailable', 'blocked', 'failed', 'invalid'],
                },
                lastOutcomeDetail: { type: String },
            },
            default: {},
        },
    },
    {
        collection: 'retailer_offers',
        timestamps: true,
    }
);

// One offer per retailer product; missing identifiers never collide.
RetailerOfferSchema.index(
    { retailer: 1, retailerProductId: 1 },
    { unique: true, partialFilterExpression: { retailerProductId: { $type: 'string' } } }
);
RetailerOfferSchema.index({ componentId: 1, retailer: 1 });
RetailerOfferSchema.index({ 'price.currency': 1 });
RetailerOfferSchema.index({ 'collectionState.lastSuccessfulCheckAt': 1 });

export default mongoose.model<IRetailerOffer>('RetailerOffer', RetailerOfferSchema);
