import CachedQueryModel from '../models/cachedQuery';
import { ComponentRecord } from '../domain/compatibility/componentRecord';

// Owns all Mongoose access for cached searches. `query_params` doubles as the
// cache key and is stored exactly as provided so existing keys keep matching.
export interface CachedSearch {
    results: ComponentRecord[];
}

export async function findFresh(
    queryType: string,
    queryParams: Record<string, any>,
    since: Date
): Promise<ComponentRecord[] | null> {
    const cached = await CachedQueryModel.findOne({
        query_type: queryType,
        query_params: queryParams,
        timestamp: { $gte: since },
    }).lean();

    return cached ? (cached.results as ComponentRecord[]) : null;
}

export async function create(
    queryType: string,
    queryParams: Record<string, any>,
    results: ComponentRecord[]
): Promise<void> {
    await CachedQueryModel.create({
        query_type: queryType,
        query_params: queryParams,
        results,
    });
}

export async function invalidateByTypes(queryTypes: string[]): Promise<void> {
    await CachedQueryModel.deleteMany({
        query_type: { $in: queryTypes },
    });
}

export async function deleteOlderThan(cutoff: Date): Promise<number> {
    const result = await CachedQueryModel.deleteMany({
        timestamp: { $lt: cutoff },
    });
    return result.deletedCount ?? 0;
}
