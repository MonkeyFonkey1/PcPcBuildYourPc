import { v4 as uuidv4 } from 'uuid';
import { CompatibilityChecker } from '../domain/compatibility/CompatibilityChecker';
import { ComponentRecord } from '../domain/compatibility/componentRecord';
import { BadRequestError, NotFoundError, ValidationError } from '../errors/applicationErrors';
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

export async function createOrUpdateBuild(input: SaveBuildInput): Promise<SessionRecord> {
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

    return sessionBuildRepository.upsertAndSaveBuilds(sessionId, builds => {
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

// Collects the distinct components referenced by the session's builds.
function collectUniqueComponents(session: SessionRecord) {
    const components = session.builds.flatMap(b => b.components);
    return components.filter((component, index, self) => {
        if (!component || Object.keys(component).length === 0) return false;
        return (
            self.findIndex(
                c => c?.type === component?.type && c?.modelName === component?.modelName
            ) === index
        );
    });
}

export async function validateSessionBuild(
    sessionId: string
): Promise<{ issues: string[] }> {
    const session = await sessionBuildRepository.findSession(sessionId);
    if (!session) {
        throw new NotFoundError('Session build not found');
    }

    const uniqueComponents = collectUniqueComponents(session);

    const normalizedModelNames = uniqueComponents.map(c =>
        c.modelName.trim().toLowerCase()
    );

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

    // Compatibility check
    const checker = new CompatibilityChecker(fetchedComponents);
    return { issues: checker.validate() };
}

export async function validateComponentStepByStep(
    sessionId: string,
    type: string,
    modelName: string
): Promise<{ issues: string[] }> {
    const session = await sessionBuildRepository.findSession(sessionId);
    if (!session) {
        throw new NotFoundError('Session not found');
    }

    const newComponent = await componentRepository.findOneByModelName(modelName);
    if (!newComponent) {
        throw new NotFoundError(`Component ${modelName} not found`);
    }

    const currentComponents = session.builds[0]?.components || [];
    const existingComponents = await componentRepository.findByExactModelNames(
        currentComponents.map(c => c.modelName)
    );

    const checker = new CompatibilityChecker([...existingComponents, newComponent]);
    return { issues: checker.validate() };
}

export async function replaceComponentInBuild(input: {
    sessionId: string;
    buildId: string;
    componentType: string;
    newComponentId: string;
}): Promise<{ build: BuildRecord }> {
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

    const updatedSession = await sessionBuildRepository.updateBuildsIfFound(sessionId, builds => {
        const build = builds.find(b => b.buildId === buildId);
        if (!build) throw new NotFoundError('Build not found');

        // Replace the old component
        build.components = build.components.map(comp =>
            comp.type === componentType ? newComponent : comp
        );

        // Recalculate total price
        build.totalPrice = build.components.reduce((sum, comp) => sum + (Number(comp.price) || 0), 0);
    });

    if (!updatedSession) {
        throw new NotFoundError('Session not found');
    }

    const build = updatedSession.builds.find(b => b.buildId === buildId);
    if (!build) throw new NotFoundError('Build not found');
    return { build };
}
