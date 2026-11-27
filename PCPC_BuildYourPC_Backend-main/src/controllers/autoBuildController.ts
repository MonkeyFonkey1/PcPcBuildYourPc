import { Request, Response } from 'express';
import { respondToServiceError } from '../errors/httpMapping';
import * as autoBuildService from '../services/autoBuildService';

export const generateAutomaticBuild = async (req: Request, res: Response): Promise<void> => {
    try {
        const { budget, preferences, sessionId } = req.body;
        const result = await autoBuildService.generateAutomaticBuild({ budget, preferences, sessionId });
        res.status(200).json({ message: 'Automatic build created', ...result });
    } catch (error) {
        respondToServiceError(res, error, 'Failed to generate automatic build');
    }
};
