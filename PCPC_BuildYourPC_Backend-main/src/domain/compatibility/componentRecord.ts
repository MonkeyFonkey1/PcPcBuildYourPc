import { SpecCorrectionRecord, SpecSourceRecord } from '../catalog/merge';

// Plain application record for a hardware component, used by domain rules,
// services and repositories. Free of Mongoose/Express dependencies; extra
// persistence fields (ids, timestamps) may be present on instances.
//
// Chapter 4 addition: identity and provenance fields are optional so legacy
// records keep satisfying this type unchanged.
export interface ComponentRecord {
    type: string;
    brand?: string;
    modelName: string;
    socket?: string;
    price: number;
    specs: Record<string, any>;
    mpn?: string;
    gtin?: string[];
    aliases?: string[];
    provenance?: {
        sourceType: string;
        reviewStatus: string;
        collectedAt?: Date;
        corrections?: SpecCorrectionRecord[];
        specSources?: SpecSourceRecord[];
    };
    lifecycle?: { status: string; archivedAt?: Date; archivedReason?: string };
    [key: string]: unknown;
}
