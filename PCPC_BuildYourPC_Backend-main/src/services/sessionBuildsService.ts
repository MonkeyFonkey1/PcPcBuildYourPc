import { v4 as uuidv4 } from 'uuid';
import { canonicalCategory } from '../domain/catalog/categorySpecs';
import { checkBuild, isMultiComponentCategory } from '../domain/compatibility/engine';
import { aggregateCheckResults, BuildCompatibilityReport } from '../domain/compatibility/results';
import { ComponentRecord } from '../domain/compatibility/componentRecord';
import { BadRequestError, CompatibilityIssuesError, NotFoundError, ValidationError } from '../errors/applicationErrors';
import { sessionBuildSchema } from '../schemas/sesionBuildSchema';
import * as componentRepository from '../repositories/componentRepository';
import * as sessionBuildRepository from '../repositories/sessionBuildRepository';
import { BuildRecord, SessionRecord } from '../repositories/sessionBuildRepository';

export interface SaveBuildInput {
    sessionId?: string;
    buildId?: string;
    components: BuildRecord['components'];
    totalPrice: number;
    aiGenerated: boolean;
    createdAt?: Date;
    expiresAt?: Date;
}

// Manual build validation: incompatible results fail (the controller turns
// non-empty issues into a 400), unknowns only warn so the save is never
// blocked by missing catalogue data.
function failingIssues(report: BuildCompatibilityReport): string[] {
    return report.results.filter(result => result.status === 'incompatible')
        .map(result => result.explanation);
}

function warningIssues(report: BuildCompatibilityReport): string[] {
    return report.results.filter(result => result.status === 'unknown')
        .map(result => result.explanation);
}

async function resolveComponents(
    references: BuildRecord['components'],
): Promise<ComponentRecord[]> {
    if (references.length === 0) return [];
    const stored = await componentRepository.findByExactModelNames(
        references.map(component => component.modelName)
    );
    const storedByName = new Map(
        stored.map(component => [component.modelName.trim().toLowerCase(), component])
    );
    return references.map(({ type, modelName, price }) =>
        storedByName.get(modelName.trim().toLowerCase()) ?? { type, modelName, price, specs: {} }
    );
}

function acceptManualBuild(components: ComponentRecord[]): string[] {
    const report = checkBuild(components);
    if (failingIssues(report).length > 0) {
        throw new CompatibilityIssuesError(report, false);
    }
    return warningIssues(report);
}

export async function getAllBuildsInSession(sessionId: string): Promise<BuildRecord[]> {
    const session = await sessionBuildRepository.findSession(sessionId);
    if (!session) {
        throw new NotFoundError('Session not found');
    }
    return session.builds;
}

export async function getBuildById(sessionId: string, buildId: string): Promise<BuildRecord> {
    const session = await sessionBuildRepository.findSession(sessionId);
    if (!session) {
        throw new NotFoundError('Session not found');
    }

    const build = session.builds.find(b => b.buildId === buildId);
    if (!build) {
        throw new NotFoundError('Build not found');
    }
    return build;
}

export async function createOrUpdateBuild(input: SaveBuildInput): Promise<SessionRecord & { warnings: string[] }> {
    let { sessionId } = input;
    const { buildId, components, totalPrice, aiGenerated } = input;

    if (!sessionId) {
        sessionId = uuidv4();
    }

    const createdAt = input.createdAt || new Date();
    const expiresAt = input.expiresAt || new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours from now

    // Validate the input using Joi
    const { error } = sessionBuildSchema.validate(
        { buildId, components, totalPrice, aiGenerated, createdAt, expiresAt },
        { abortEarly: false }
    );
    if (error) {
        throw new ValidationError('Validation error', error.details);
    }

    const warnings = acceptManualBuild(await resolveComponents(components));
    const session = await sessionBuildRepository.upsertAndSaveBuilds(sessionId, builds => {
        const existingBuildIndex = builds.findIndex(b => b.buildId === buildId);

        if (existingBuildIndex !== -1) {
            builds[existingBuildIndex] = {
                buildId: buildId!,
                components,
                totalPrice,
                createdAt,
                expiresAt,
                aiGenerated,
            };
        } else {
            builds.push({
                buildId: buildId || uuidv4(),
                components,
                totalPrice,
                createdAt,
                expiresAt,
                aiGenerated,
            });
        }
    });
    return { ...session, warnings };
}

export async function deleteBuildById(sessionId: string, buildId: string): Promise<void> {
    const updated = await sessionBuildRepository.updateBuildsIfFound(sessionId, builds => {
        const index = builds.findIndex(b => b.buildId === buildId);
        if (index !== -1) {
            builds.splice(index, 1);
        }
    });

    if (!updated) {
        throw new NotFoundError('Session not found');
    }
}

export async function validateSessionBuild(
    sessionId: string
): Promise<{ issues: string[]; warnings: string[] }> {
    const session = await sessionBuildRepository.findSession(sessionId);
    if (!session) {
        throw new NotFoundError('Session build not found');
    }

    const references = session.builds.flatMap(build => build.components);

    const normalizedModelNames = [...new Set(references.map(c => c.modelName.trim().toLowerCase()))];

    const fetchedComponents = await componentRepository.findByModelNames(normalizedModelNames);

    // Compare fetched components with required components
    const missingComponents = normalizedModelNames.filter(
        name => !fetchedComponents.some(c => c.modelName.trim().toLowerCase() === name)
    );

    if (missingComponents.length > 0) {
        console.log('Missing Components Debugging:', missingComponents);
        throw new NotFoundError(
            'Some components are missing from the database.',
            { missingComponents }
        );
    }

    // Compatibility check through the unified engine (Chapter 6)
    const byName = new Map(fetchedComponents.map(part => [part.modelName.trim().toLowerCase(), part]));
    const report = aggregateCheckResults(session.builds.flatMap(build =>
        checkBuild(build.components.map(part => byName.get(part.modelName.trim().toLowerCase())!)).results
    ));
    return { issues: failingIssues(report), warnings: warningIssues(report) };
}

export async function validateComponentStepByStep(
    sessionId: string,
    type: string,
    modelName: string
): Promise<{ issues: string[]; warnings: string[] }> {
    const session = await sessionBuildRepository.findSession(sessionId);
    if (!session) {
        throw new NotFoundError('Session not found');
    }

    const newComponent = await componentRepository.findOneByModelName(modelName);
    if (!newComponent) {
        throw new NotFoundError(`Component ${modelName} not found`);
    }

    const category = canonicalCategory(type);
    if (!category || canonicalCategory(newComponent.type) !== category) {
        throw new BadRequestError('Component type does not match the requested category');
    }

    const currentComponents = session.builds.at(-1)?.components ?? [];
    const remaining = isMultiComponentCategory(category)
        ? currentComponents
        : currentComponents.filter(part => canonicalCategory(part.type) !== category);
    const report = checkBuild([...await resolveComponents(remaining), newComponent]);
    return { issues: failingIssues(report), warnings: warningIssues(report) };
}

export async function replaceComponentInBuild(input: {
    sessionId: string;
    buildId: string;
    componentType: string;
    newComponentId: string;
}): Promise<{ build: BuildRecord; warnings: string[] }> {
    const { sessionId, buildId, componentType, newComponentId } = input;

    const session = await sessionBuildRepository.findSession(sessionId);
    if (!session) {
        throw new NotFoundError('Session not found');
    }

    if (!session.builds.some(b => b.buildId === buildId)) {
        throw new NotFoundError('Build not found');
    }

    // Find the new component in the database
    const newComponent = await componentRepository.findById(newComponentId);
    if (!newComponent) {
        throw new NotFoundError('New component not found in the database');
    }

    const category = canonicalCategory(componentType);
    if (!category || canonicalCategory(newComponent.type) !== category) {
        throw new BadRequestError('Component type does not match the replacement category');
    }

    let replacementWarnings: string[] = [];
    const updatedSession = await sessionBuildRepository.updateBuildsIfFound(sessionId, async builds => {
        const build = builds.find(b => b.buildId === buildId);
        if (!build) throw new NotFoundError('Build not found');

        const matchesCategory = (part: BuildRecord['components'][number]) =>
            canonicalCategory(part.type) === category;
        if (!build.components.some(matchesCategory)) {
            throw new BadRequestError('Build has no component in the replacement category');
        }

        const resolved = await resolveComponents(build.components);
        const projected = resolved.map((part, index) =>
            matchesCategory(build.components[index]) ? newComponent : part
        );
        replacementWarnings = acceptManualBuild(projected);

        build.components = build.components.map(part => matchesCategory(part) ? newComponent : part);

        // Recalculate total price
        build.totalPrice = build.components.reduce((sum, comp) => sum + (Number(comp.price) || 0), 0);
    });

    if (!updatedSession) {
        throw new NotFoundError('Session not found');
    }

    const updatedBuild = updatedSession.builds.find(b => b.buildId === buildId);
    if (!updatedBuild) throw new NotFoundError('Build not found');
    return { build: updatedBuild, warnings: replacementWarnings };
}
