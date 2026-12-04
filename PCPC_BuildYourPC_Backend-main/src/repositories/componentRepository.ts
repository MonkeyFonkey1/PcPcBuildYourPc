import mongoose from 'mongoose';
import ComponentModel, { IComponent } from '../models/component';
import { ComponentRecord } from '../domain/compatibility/componentRecord';
import { canonicalCategory, validateSpecs } from '../domain/catalog/categorySpecs';
import { BadRequestError } from '../errors/applicationErrors';

// Owns all Mongoose access for components and maps persistence documents to
// plain application records. Services never see Mongoose models or queries.
//
// Structured search filters are mapped here so the Mongo query shape (and
// therefore the stored cache keys built from it) stays byte-identical to the
// pre-refactor behaviour.

export interface ComponentSearchFilter {
    type?: string;
    socket?: string;
    memoryType?: string;
    brand?: string;
    wattage?: number;
    minPrice?: number;
    maxPrice?: number;
}

export function buildSearchQuery(filter: ComponentSearchFilter): Record<string, any> {
    const query: any = {};
    if (filter.type) query.type = filter.type;
    if (filter.socket) query['specs.socket'] = filter.socket;
    if (filter.memoryType) query['specs.memoryType'] = filter.memoryType;
    if (filter.wattage !== undefined) query['specs.wattage'] = { $gte: filter.wattage };
    if (filter.brand) query.brand = filter.brand;
    if (filter.minPrice !== undefined || filter.maxPrice !== undefined) {
        query.price = {};
        if (filter.minPrice !== undefined) query.price.$gte = filter.minPrice;
        if (filter.maxPrice !== undefined) query.price.$lte = filter.maxPrice;
    }
    return query;
}

function toRecord(document: IComponent): ComponentRecord {
    return toLeanRecord(document.toObject());
}

function toLeanRecord(document: unknown): ComponentRecord {
    const record = document as ComponentRecord;
    // Older rows can lack specs and Mongoose omits empty objects on toObject().
    return { ...record, specs: record.specs ?? {} };
}

export function isValidComponentId(id: string): boolean {
    return mongoose.isValidObjectId(id);
}

export async function findById(id: string): Promise<ComponentRecord | null> {
    const component = await ComponentModel.findById(id);
    return component ? toRecord(component) : null;
}

export async function findAll(): Promise<ComponentRecord[]> {
    const components = await ComponentModel.find();
    return components.map(toRecord);
}

export async function findByQuery(query: Record<string, any>): Promise<ComponentRecord[]> {
    const components = await ComponentModel.find(query).lean();
    return components.map(toLeanRecord);
}

export async function findOneByModelName(modelName: string): Promise<ComponentRecord | null> {
    const component = await ComponentModel.findOne({ modelName }).lean();
    return component ? toLeanRecord(component) : null;
}

export async function findByModelNames(modelNames: string[]): Promise<ComponentRecord[]> {
    const components = await ComponentModel.find({
        modelName: { $in: modelNames.map(name => new RegExp(`^${name}$`, 'i')) },
    }).lean();
    return components.map(toLeanRecord);
}

// Step-by-step validation historically uses exact, case-sensitive names.
// Keep this distinct from the legacy whole-session regex lookup above.
export async function findByExactModelNames(modelNames: string[]): Promise<ComponentRecord[]> {
    const components = await ComponentModel.find({ modelName: { $in: modelNames } }).lean();
    return components.map(toLeanRecord);
}

export async function create(data: Partial<ComponentRecord>): Promise<ComponentRecord> {
    const component = await ComponentModel.create(data);
    return toRecord(component);
}

export async function updateById(
    id: string,
    updates: Partial<ComponentRecord>
): Promise<ComponentRecord | null> {
    // Query validators cannot evaluate the document's category, so updates
    // that change specs or category validate the effective combination.
    if (updates.specs !== undefined || updates.type !== undefined) {
        let type = updates.type;
        let specs = updates.specs;
        if (type === undefined || specs === undefined) {
            const existing = await ComponentModel.findById(id).select('type specs').lean();
            if (!existing) return null;
            if (type === undefined) type = existing.type;
            if (specs === undefined) specs = existing.specs;
        }
        const category = canonicalCategory(String(type ?? ''));
        if (category && !validateSpecs(category, specs).ok) {
            throw new BadRequestError('specs do not satisfy the category-specific validation rules');
        }
    }

    const component = await ComponentModel.findByIdAndUpdate(id, updates, {
        new: true,
        runValidators: true,
    });
    return component ? toRecord(component) : null;
}

export async function deleteById(id: string): Promise<ComponentRecord | null> {
    const component = await ComponentModel.findByIdAndDelete(id);
    return component ? toRecord(component) : null;
}
