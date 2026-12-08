import mongoose from 'mongoose';
import RetailerOfferModel, {
    Availability,
    CollectionOutcome,
    IRetailerOffer,
} from '../models/retailerOffer';

// Owns all Mongoose access for retailer offers and maps persistence documents
// to plain application records, following the Chapter 3 repository boundary.

export interface OfferPriceRecord {
    amountBani: number;
    currency: 'RON';
}

export interface OfferCollectionRecord {
    lastSuccessfulCheckAt?: Date;
    lastAttemptAt?: Date;
    lastOutcome?: CollectionOutcome;
    lastOutcomeDetail?: string;
}

export interface RetailerOfferRecord {
    _id: mongoose.Types.ObjectId;
    componentId: mongoose.Types.ObjectId;
    retailer: string;
    retailerProductId: string;
    url?: string;
    price?: OfferPriceRecord;
    availability: Availability;
    collectionState: OfferCollectionRecord;
    createdAt: Date;
    updatedAt: Date;
}

function toRecord(document: IRetailerOffer): RetailerOfferRecord {
    return document.toObject() as unknown as RetailerOfferRecord;
}

function toLeanRecord(document: unknown): RetailerOfferRecord {
    return document as RetailerOfferRecord;
}

export async function createOffer(data: {
    componentId: string;
    retailer: string;
    retailerProductId: string;
    url?: string;
    price?: OfferPriceRecord;
    availability?: Availability;
}): Promise<RetailerOfferRecord> {
    const offer = await RetailerOfferModel.create(data);
    return toRecord(offer);
}

export async function findByComponent(
    componentId: string
): Promise<RetailerOfferRecord[]> {
    const offers = await RetailerOfferModel.find({ componentId }).lean();
    return offers.map(toLeanRecord);
}

// Whole-catalogue snapshot for the automatic-selection workflow (Chapter 8
// stage 3). Eligibility filtering happens in the domain/service layer, not
// here — the repository only reads.
export async function findAll(): Promise<RetailerOfferRecord[]> {
    const offers = await RetailerOfferModel.find().lean();
    return offers.map(toLeanRecord);
}

export async function findByComponentAndRetailer(
    componentId: string,
    retailer: string
): Promise<RetailerOfferRecord | null> {
    const offer = await RetailerOfferModel.findOne({ componentId, retailer }).lean();
    return offer ? toLeanRecord(offer) : null;
}

export async function findByRetailerProduct(
    retailer: string,
    retailerProductId: string
): Promise<RetailerOfferRecord | null> {
    const offer = await RetailerOfferModel.findOne({ retailer, retailerProductId }).lean();
    return offer ? toLeanRecord(offer) : null;
}

export async function findById(offerId: string): Promise<RetailerOfferRecord | null> {
    if (!mongoose.isValidObjectId(offerId)) return null;
    const offer = await RetailerOfferModel.findById(offerId).lean();
    return offer ? toLeanRecord(offer) : null;
}

export interface SuccessfulCheckInput {
    price?: OfferPriceRecord;
    availability: Availability;
}

// A successful check refreshes price (when offered) and availability, and
// advances lastSuccessfulCheckAt. Absent price leaves the known one intact —
// a successful page without a visible price is not a price of zero.
//
// The write is conditional on `notAfterLastAttemptAt` when provided: if another
// run (possibly another process) recorded an attempt after the caller started
// its fetch, the update matches nothing and returns null — an older response
// can never overwrite newer data. The caller must treat null as 'skipped'.
export async function recordSuccessfulCheck(
    offerId: string,
    input: SuccessfulCheckInput & { notAfterLastAttemptAt?: Date }
): Promise<RetailerOfferRecord | null> {
    const now = new Date();
    const update: Record<string, unknown> = {
        'collectionState.lastSuccessfulCheckAt': now,
        'collectionState.lastAttemptAt': now,
        'collectionState.lastOutcome': 'success',
        availability: input.availability,
    };
    if (input.price) update.price = input.price;

    const filter: Record<string, unknown> = { _id: offerId };
    if (input.notAfterLastAttemptAt) {
        filter.$or = [
            { 'collectionState.lastAttemptAt': { $exists: false } },
            { 'collectionState.lastAttemptAt': { $lte: input.notAfterLastAttemptAt } },
        ];
    }

    const offer = await RetailerOfferModel.findOneAndUpdate(
        filter,
        {
            $set: update,
            // A prior attempt's failure detail must not survive a success;
            // $set-undefined is dropped by the driver, $unset actually clears.
            $unset: { 'collectionState.lastOutcomeDetail': '' },
        },
        { new: true, runValidators: true, context: 'query' }
    );
    return offer ? toRecord(offer) : null;
}

export interface FailedAttemptInput {
    outcome: Exclude<CollectionOutcome, 'success'>;
    detail?: string;
}

// A failed attempt records only the attempt. Price, availability and the
// last-successful-check timestamp are untouched by design. The write is
// conditional on `notAfterLastAttemptAt` (see recordSuccessfulCheck).
export async function recordFailedAttempt(
    offerId: string,
    input: FailedAttemptInput & { notAfterLastAttemptAt?: Date }
): Promise<RetailerOfferRecord | null> {
    const filter: Record<string, unknown> = { _id: offerId };
    if (input.notAfterLastAttemptAt) {
        filter.$or = [
            { 'collectionState.lastAttemptAt': { $exists: false } },
            { 'collectionState.lastAttemptAt': { $lte: input.notAfterLastAttemptAt } },
        ];
    }
    const offer = await RetailerOfferModel.findOneAndUpdate(
        filter,
        {
            $set: {
                'collectionState.lastAttemptAt': new Date(),
                'collectionState.lastOutcome': input.outcome,
                'collectionState.lastOutcomeDetail': input.detail,
            },
        },
        { new: true, runValidators: true, context: 'query' }
    );
    return offer ? toRecord(offer) : null;
}
