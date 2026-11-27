import {
    buildCompatibilityCacheKey,
    getComponentMemoryType,
    getComponentSocket,
} from '../domain/compatibility/componentAccessors';
import { CompatibilityChecker } from '../domain/compatibility/CompatibilityChecker';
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

export async function searchCompatibleComponents(
    type: string,
    sessionId: string
): Promise<ComponentRecord[]> {
    const session = await sessionBuildRepository.findSession(sessionId);

    if (!session) {
        throw new NotFoundError('Session not found');
    }

    const build = session.builds.at(-1);
    if (!build) {
        throw new NotFoundError('No build found in session');
    }

    const motherboardFromBuild = build.components.find(c => c.type === 'Motherboard');
    const motherboard = await getFullComponent(motherboardFromBuild);

    if (!motherboard || !motherboard.specs) {
        throw new BadRequestError('No valid motherboard specs found in build');
    }

    const cacheKey = buildCompatibilityCacheKey(type, motherboard);

    const cached = await cachedQueryRepository.findFresh(
        'compatibility_search',
        cacheKey,
        new Date(Date.now() - CACHE_EXPIRY_MS)
    );

    if (cached) {
        console.log('⚡ Cache hit (compatibility search)');
        return cached;
    }

    let compatibleComponents = await componentRepository.findByQuery({ type });

    const checker = new CompatibilityChecker([]);

    switch (type) {
        case 'RAM':
            compatibleComponents = checker.getCompatibleRAM(motherboard, compatibleComponents);
            break;
        // Storage filtering stays disabled here; enabling it is part of the
        // Chapter 6 compatibility consolidation, not this structural refactor.
        case 'CPU':
            compatibleComponents = checker.getCompatibleCPUs(motherboard, compatibleComponents);
            break;
        case 'Case':
        case 'PC Case':
            compatibleComponents = checker.getCompatibleCases(motherboard, compatibleComponents);
            break;
    }

    await cachedQueryRepository.create('compatibility_search', cacheKey, compatibleComponents);

    return compatibleComponents;
}

export async function getCompatibleMotherboards(
    sessionId: string
): Promise<ComponentRecord[]> {
    const session = await sessionBuildRepository.findSession(sessionId);

    if (!session) {
        throw new NotFoundError('Session not found');
    }

    const build = session.builds.at(-1);
    if (!build) {
        throw new NotFoundError('No build found in session');
    }

    const cpuComponent = build.components.find(c => c.type === 'CPU');
    const ramComponent = build.components.find(c => c.type === 'RAM');

    if (!cpuComponent && !ramComponent) {
        throw new BadRequestError('No CPU or RAM found in build to determine compatibility');
    }

    const fullCPU = cpuComponent
        ? await componentRepository.findOneByModelName(cpuComponent.modelName)
        : null;
    const fullRAM = ramComponent
        ? await componentRepository.findOneByModelName(ramComponent.modelName)
        : null;

    let motherboards = await componentRepository.findByQuery({ type: 'Motherboard' });

    const cpuSocket = getComponentSocket(fullCPU);
    if (cpuSocket) {
        motherboards = motherboards.filter(mb => getComponentSocket(mb) === cpuSocket);
    }

    const ramType = getComponentMemoryType(fullRAM);
    if (ramType) {
        motherboards = motherboards.filter(mb => getComponentMemoryType(mb) === ramType);
    }

    return motherboards;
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
