import { Request, Response } from 'express';
import { respondToServiceError } from '../errors/httpMapping';
import * as sessionBuildsService from '../services/sessionBuildsService';

export const getAllBuildsInSession = async (req: Request, res: Response): Promise<void> => {
    try {
        res.json(await sessionBuildsService.getAllBuildsInSession(req.params.sessionId));
    } catch (error) {
        respondToServiceError(res, error, 'Error fetching builds');
    }
};

export const getBuildById = async (req: Request, res: Response): Promise<void> => {
    try {
        res.json(await sessionBuildsService.getBuildById(req.params.sessionId, req.params.buildId));
    } catch (error) {
        respondToServiceError(res, error, 'Error fetching build');
    }
};

// Saved-versus-current price comparison for one draft (Chapter 7 stage 3).
export const getBuildPriceComparison = async (req: Request, res: Response): Promise<void> => {
    try {
        res.json(await sessionBuildsService.getSavedBuildWithCurrentPrices(
            req.params.sessionId,
            req.params.buildId
        ));
    } catch (error) {
        respondToServiceError(res, error, 'Error fetching saved prices');
    }
};

// Creates an empty session for a fresh visitor; the sessionId is
// server-generated (Chapter 7).
export const createSession = async (req: Request, res: Response): Promise<void> => {
    try {
        const session = await sessionBuildsService.createSession();
        res.status(201).json({ sessionId: session.sessionId, builds: session.builds });
    } catch (error) {
        respondToServiceError(res, error, 'Error creating session');
    }
};

export const createOrUpdateBuild = async (req: Request, res: Response): Promise<void> => {
    try {
        const { buildId, components, aiGenerated, intent } = req.body;
        if (['totalPrice', 'createdAt', 'expiresAt'].some(field => Object.prototype.hasOwnProperty.call(req.body, field))) {
            res.status(400).json({ message: 'Totals and timestamps are set by the server' });
            return;
        }
        const session = await sessionBuildsService.createOrUpdateBuild({
            sessionId: req.params.sessionId || undefined,
            buildId,
            components,
            aiGenerated,
            intent,
        });
        res.status(200).json({
            sessionId: session.sessionId,
            buildId: session.buildId,
            warnings: session.warnings,
            unavailableComponents: session.unavailableComponents,
            missingCategories: session.missingCategories,
            builds: session.builds,
        });
    } catch (error) {
        respondToServiceError(res, error, 'Error creating or updating build');
    }
};

export const deleteBuildById = async (req: Request, res: Response): Promise<void> => {
    try {
        await sessionBuildsService.deleteBuildById(req.params.sessionId, req.params.buildId);
        res.json({ message: 'Build deleted successfully' });
    } catch (error) {
        respondToServiceError(res, error, 'Error deleting build');
    }
};

export const validateSessionBuild = async (req: Request, res: Response): Promise<void> => {
    try {
        const { buildId } = req.body;
        const { sessionId } = req.params;

        // Without a buildId the endpoint is an honest per-draft overview:
        // each draft gets its own verdict, results are never merged.
        if (!buildId) {
            res.status(200).json(await sessionBuildsService.summarizeSessionBuilds(sessionId));
            return;
        }

        const { issues, warnings, unavailableComponents, missingCategories } =
            await sessionBuildsService.validateSessionBuild(sessionId, buildId);

        if (issues.length > 0) {
            res.status(400).json({
                message: 'Compatibility issues found',
                issues,
                warnings,
                unavailableComponents,
                missingCategories,
            });
        } else {
            res.status(200).json({
                message: warnings.length ? 'Build has unverified compatibility checks.' : 'Build is fully compatible!',
                warnings,
                unavailableComponents,
                missingCategories,
            });
        }
    } catch (error) {
        respondToServiceError(res, error, 'Error validating compatibility');
    }
};

export const validateComponentStepByStep = async (req: Request, res: Response): Promise<void> => {
    try {
        const { buildId, type, modelName } = req.body;
        const { issues, warnings, unavailableComponents, missingCategories } =
            await sessionBuildsService.validateComponentStepByStep(
                req.params.sessionId,
                buildId,
                type,
                modelName
            );

        if (issues.length > 0) {
            res.status(400).json({
                message: 'Compatibility issues found',
                issues,
                warnings,
                unavailableComponents,
                missingCategories,
            });
        } else {
            res.status(200).json({
                message: warnings.length ? `Component ${type} (${modelName}) has unverified compatibility checks.`
                    : `Component ${type} (${modelName}) is compatible.`,
                warnings,
                unavailableComponents,
                missingCategories,
            });
        }
    } catch (error) {
        respondToServiceError(res, error, 'Error validating component');
    }
};

export const replaceComponentInBuild = async (req: Request, res: Response): Promise<void> => {
    try {
        const { sessionId, buildId, componentType, newComponentId } = req.body;
        const { build, warnings, unavailableComponents, missingCategories } =
            await sessionBuildsService.replaceComponentInBuild({
                sessionId,
                buildId,
                componentType,
                newComponentId,
            });
        res.status(200).json({
            message: 'Component replaced successfully',
            build,
            warnings,
            unavailableComponents,
            missingCategories,
        });
    } catch (error) {
        respondToServiceError(res, error, 'Failed to replace component');
    }
};
