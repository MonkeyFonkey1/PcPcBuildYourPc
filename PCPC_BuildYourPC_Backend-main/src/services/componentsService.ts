import { buildCompatibilityCacheKey } from '../domain/compatibility/componentAccessors';
import { listCompatible, supportsCompatibleFiltering } from '../domain/compatibility/engine';
import { ComponentRecord } from '../domain/compatibility/componentRecord';
import { BadRequestError, NotFoundError } from '../errors/applicationErrors';
import * as componentRepository from '../repositories/componentRepository';
import { ComponentSearchFilter } from '../repositories/componentRepository';
import * as cachedQueryRepository from '../repositories/cachedQueryRepository';
import * as sessionBuildRepository from '../repositories/sessionBuildRepository';

const CACHE_EXPIRY_MS = 60 * 60 * 1000; // 1 hour
const COMPONENT_CACHE_TYPES = ['component_search', 'compatibility_search'];

// Fills in full specifications for a build component reference that only
// carries identity fields. References that already carry specs are full
// component records stored from complete data, hence the single assertion.
async function getFullComponent(
    component: { specs?: Record<string, any>; modelName?: string } | null | undefined
): Promise<ComponentRecord | null> {
    if (component?.specs) return component as ComponentRecord;
    if (!component?.modelName) return null;
    return componentRepository.findOneByModelName(component.modelName);
}

async function invalidateComponentCaches(): Promise<void> {
    await cachedQueryRepository.invalidateByTypes(COMPONENT_CACHE_TYPES);
}

export async function getAllComponents(): Promise<ComponentRecord[]> {
    return componentRepository.findAll();
}

export async function getComponentById(id: string): Promise<ComponentRecord> {
    if (!componentRepository.isValidComponentId(id)) {
        throw new BadRequestError('Invalid ObjectId format');
    }

    const component = await componentRepository.findById(id);
    if (!component) {
        throw new NotFoundError('Component not found');
    }
    return component;
}

// The compatibility search is draft-scoped (Chapter 7 stage 2): the caller
// must name the draft being edited so the build's actual selections — not
// the session's last build — drive the filtering. The cache key already
// covers the full draft component state (engineVersion 2), so results cached
// for a different draft's state can never be returned.
export async function searchCompatibleComponents(
    type: string,
    sessionId: string,
    buildId: string
): Promise<ComponentRecord[]> {
    if (!buildId) {
        throw new BadRequestError('buildId is required to scope the search to a draft');
    }

    const session = await sessionBuildRepository.findSession(sessionId);

    if (!session) {
        throw new NotFoundError('Session not found');
    }

    const build = session.builds.find(candidate => candidate.buildId === buildId);
    if (!build) {
        throw new NotFoundError('Build not found');
    }

    const resolved = await Promise.all(build.components.map(getFullComponent));
    const buildComponents = resolved.filter((part): part is ComponentRecord => part !== null);
    const cacheKey = buildCompatibilityCacheKey(type, buildComponents);

    const cached = await cachedQueryRepository.findFresh(
        'compatibility_search',
        cacheKey,
        new Date(Date.now() - CACHE_EXPIRY_MS)
    );

    if (cached) {
        console.log('⚡ Cache hit (compatibility search)');
        return cached;
    }

    const candidates = await componentRepository.findByQuery({ type });

    const compatibleComponents = supportsCompatibleFiltering(type)
        ? listCompatible(type, buildComponents, candidates)
        : candidates;

    await cachedQueryRepository.create('compatibility_search', cacheKey, compatibleComponents);

    return compatibleComponents;
}

export async function getCompatibleMotherboards(
    sessionId: string,
    buildId: string
): Promise<ComponentRecord[]> {
    return searchCompatibleComponents('Motherboard', sessionId, buildId);
}

export async function searchComponentsWithoutCompatibility(
    filter: ComponentSearchFilter
): Promise<ComponentRecord[]> {
    const query = componentRepository.buildSearchQuery(filter);

    const cached = await cachedQueryRepository.findFresh(
        'component_search',
        query,
        new Date(Date.now() - CACHE_EXPIRY_MS)
    );

    if (cached) {
        return cached;
    }

    const components = await componentRepository.findByQuery(query);
    await cachedQueryRepository.create('component_search', query, components);

    return components;
}

export async function addComponent(data: Partial<ComponentRecord>): Promise<ComponentRecord> {
    // Trust model: direct catalogue entries are manual input, unverified until
    // reviewed. Explicit provenance from the caller wins.
    const created = await componentRepository.create({
        ...data,
        provenance: data.provenance ?? {
            sourceType: 'manual',
            reviewStatus: 'unverified',
            corrections: [],
        },
    });
    await invalidateComponentCaches();
    return created;
}

export async function updateComponent(
    id: string,
    updates: Partial<ComponentRecord>
): Promise<ComponentRecord> {
    if (!componentRepository.isValidComponentId(id)) {
        throw new BadRequestError('Invalid ObjectId format');
    }

    const updated = await componentRepository.updateById(id, updates);
    if (!updated) {
        throw new NotFoundError('Component not found');
    }

    await invalidateComponentCaches();
    return updated;
}

export async function deleteComponent(id: string): Promise<void> {
    if (!componentRepository.isValidComponentId(id)) {
        throw new BadRequestError('Invalid ObjectId format');
    }

    const deleted = await componentRepository.deleteById(id);
    if (!deleted) {
        throw new NotFoundError('Component not found');
    }
    await invalidateComponentCaches();
}
