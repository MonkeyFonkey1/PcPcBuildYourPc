import { Request, Response } from 'express';
import { respondToServiceError } from '../errors/httpMapping';
import * as componentsService from '../services/componentsService';
import { ComponentSearchFilter } from '../repositories/componentRepository';

// Controllers only read validated input, invoke services and translate
// outcomes into HTTP responses. All queries and workflow decisions live in
// the services and repositories.

function getSingleQueryValue(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined;

    const trimmed = value.trim();
    return trimmed || undefined;
}

function parseNonNegativeQueryNumber(value: unknown): number | undefined {
    if (value === undefined) return undefined;

    const rawValue = getSingleQueryValue(value);
    if (!rawValue) return Number.NaN;

    const parsedValue = Number(rawValue);
    return Number.isFinite(parsedValue) && parsedValue >= 0
        ? parsedValue
        : Number.NaN;
}

export const getComponentById = async (req: Request, res: Response): Promise<void> => {
    try {
        res.json(await componentsService.getComponentById(req.params.id));
    } catch (error) {
        respondToServiceError(res, error, 'Error fetching component');
    }
};

export const getAllComponents = async (req: Request, res: Response): Promise<void> => {
    try {
        res.json(await componentsService.getAllComponents());
    } catch (error) {
        respondToServiceError(res, error, 'Error fetching components');
    }
};

export const searchComponents = async (req: Request, res: Response): Promise<void> => {
    const type = getSingleQueryValue(req.query.type);
    const sessionId = getSingleQueryValue(req.query.sessionId);
    const buildId = getSingleQueryValue(req.query.buildId);

    if (!type || !sessionId || !buildId) {
        res.status(400).json({ message: 'Missing required query parameters: type, sessionId or buildId' });
        return;
    }

    try {
        res.json(await componentsService.searchCompatibleComponents(type, sessionId, buildId));
    } catch (error) {
        respondToServiceError(res, error, 'Error searching components');
    }
};

export const getCompatibleMotherboards = async (req: Request, res: Response): Promise<void> => {
    const sessionId = getSingleQueryValue(req.query.sessionId);
    const buildId = getSingleQueryValue(req.query.buildId);

    if (!sessionId || !buildId) {
        res.status(400).json({ message: 'Missing sessionId or buildId' });
        return;
    }

    try {
        res.status(200).json(await componentsService.getCompatibleMotherboards(sessionId, buildId));
    } catch (error) {
        respondToServiceError(res, error, 'Error fetching compatible motherboards');
    }
};

export const searchComponentsWithoutCompatibilty = async (
    req: Request,
    res: Response
): Promise<void> => {
    const filter: ComponentSearchFilter = {
        type: getSingleQueryValue(req.query.type),
        socket: getSingleQueryValue(req.query.socket),
        memoryType: getSingleQueryValue(req.query.memoryType),
        brand: getSingleQueryValue(req.query.brand),
        wattage: parseNonNegativeQueryNumber(req.query.wattage),
        minPrice: parseNonNegativeQueryNumber(req.query.minPrice),
        maxPrice: parseNonNegativeQueryNumber(req.query.maxPrice),
    };

    const invalidNumber = [filter.wattage, filter.minPrice, filter.maxPrice].some(
        value => value !== undefined && Number.isNaN(value)
    );

    if (invalidNumber) {
        res.status(400).json({
            message: 'wattage, minPrice and maxPrice must be non-negative numbers',
        });
        return;
    }

    if (
        filter.minPrice !== undefined &&
        filter.maxPrice !== undefined &&
        filter.minPrice > filter.maxPrice
    ) {
        res.status(400).json({ message: 'minPrice cannot be greater than maxPrice' });
        return;
    }

    try {
        res.json(await componentsService.searchComponentsWithoutCompatibility(filter));
    } catch (error) {
        respondToServiceError(res, error, 'Error searching components');
    }
};

export const addComponent = async (req: Request, res: Response): Promise<void> => {
    try {
        res.status(201).json(await componentsService.addComponent(req.body));
    } catch (error) {
        respondToServiceError(res, error, 'Error adding component');
    }
};

export const updateComponent = async (req: Request, res: Response): Promise<void> => {
    try {
        res.json(await componentsService.updateComponent(req.params.id, req.body));
    } catch (error) {
        respondToServiceError(res, error, 'Error updating component');
    }
};

export const deleteComponent = async (req: Request, res: Response): Promise<void> => {
    try {
        await componentsService.deleteComponent(req.params.id);
        res.json({ message: 'Component deleted successfully' });
    } catch (error) {
        respondToServiceError(res, error, 'Error deleting component');
    }
};
