import { Request, Response } from 'express';
import { respondToServiceError } from '../errors/httpMapping';
import * as sessionBuildsService from '../services/sessionBuildsService';
import { BuildRecord } from '../repositories/sessionBuildRepository';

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

export const createOrUpdateBuild = async (req: Request, res: Response): Promise<void> => {
    try {
        const { buildId, components, totalPrice, aiGenerated } = req.body;
        const session = await sessionBuildsService.createOrUpdateBuild({
            sessionId: req.params.sessionId || undefined,
            buildId,
            components,
            totalPrice,
            aiGenerated,
            createdAt: req.body.createdAt,
            expiresAt: req.body.expiresAt,
        });
        res.status(200).json(session);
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
        const { issues } = await sessionBuildsService.validateSessionBuild(req.body.sessionId);

        if (issues.length > 0) {
            res.status(400).json({
                message: 'Compatibility issues found',
                issues,
            });
        } else {
            res.status(200).json({ message: 'Build is fully compatible!' });
        }
    } catch (error) {
        respondToServiceError(res, error, 'Error validating compatibility');
    }
};

export const validateComponentStepByStep = async (req: Request, res: Response): Promise<void> => {
    try {
        const { type, modelName } = req.body;
        const { issues } = await sessionBuildsService.validateComponentStepByStep(
            req.params.sessionId,
            type,
            modelName
        );

        if (issues.length > 0) {
            res.status(400).json({
                message: 'Compatibility issues found',
                issues,
            });
        } else {
            res.status(200).json({
                message: `Component ${type} (${modelName}) is compatible.`,
            });
        }
    } catch (error) {
        respondToServiceError(res, error, 'Error validating component');
    }
};

export const replaceComponentInBuild = async (req: Request, res: Response): Promise<void> => {
    try {
        const { sessionId, buildId, componentType, newComponentId } = req.body;
        const { build } = await sessionBuildsService.replaceComponentInBuild({
            sessionId,
            buildId,
            componentType,
            newComponentId,
        });
        res.status(200).json({ message: 'Component replaced successfully', build });
    } catch (error) {
        respondToServiceError(res, error, 'Failed to replace component');
    }
};
