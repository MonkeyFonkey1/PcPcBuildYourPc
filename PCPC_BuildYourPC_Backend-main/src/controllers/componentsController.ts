import { Request, Response } from 'express';
import Component, { IComponent } from '../models/component';
import mongoose from 'mongoose';
import CachedQuery from '../models/cachedQuery';
import { CompatibilityChecker } from "../utils/CompatibiltyChecker";
import SessionBuild from "../models/sessionBuild";
import {
    buildCompatibilityCacheKey,
    getComponentMemoryType,
    getComponentSocket,
} from '../utils/componentCompatibility';


const CACHE_EXPIRY_MS = 60 * 60 * 1000; // 1 hour
const COMPONENT_CACHE_TYPES = ['component_search', 'compatibility_search'];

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

async function invalidateComponentCaches(): Promise<void> {
    await CachedQuery.deleteMany({
        query_type: { $in: COMPONENT_CACHE_TYPES },
    });
}

async function getFullComponent(component: IComponent | any): Promise<IComponent | null> {
    if (component?.specs) return component;
    return await Component.findOne({ modelName: component?.modelName }).lean() as IComponent | null;
}


export const getComponentById = async (req: Request, res: Response) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) {
            res.status(400).json({ message: 'Invalid ObjectId format' });
            return;
        }

        const component = await Component.findById(req.params.id);
        if (!component) {
            res.status(404).json({ message: 'Component not found' });
            return;
        }
        res.json(component);
    } catch (error) {
        res.status(500).json({ message: 'Error fetching component', error });
    }
};

export const getAllComponents = async (req: Request, res: Response) => {
    try {
        const components = await Component.find();
        res.json(components);
    } catch (error) {
        res.status(500).json({ message: 'Error fetching components', error });
    }
};


export const searchComponents = async (req: Request, res: Response): Promise<void> => {
    const type = getSingleQueryValue(req.query.type);
    const sessionId = getSingleQueryValue(req.query.sessionId);

    if (!type || !sessionId) {
        res.status(400).json({ message: "Missing required query parameters: type or sessionId" });
        return;
    }

    try {
        const query: any = { type };
        const sessionBuild = await SessionBuild.findOne({ sessionId });

        if (!sessionBuild) {
            res.status(404).json({ message: "Session not found" });
            return;
        }

        const build = sessionBuild.builds.at(-1);
        if (!build) {
            res.status(404).json({ message: "No build found in session" });
            return;
        }
        
        const motherboardFromBuild = build.components.find((c: any) => c.type === "Motherboard") as IComponent;
        const motherboard = await getFullComponent(motherboardFromBuild);

        if (!motherboard || !motherboard.specs) {
             res.status(400).json({ message: "No valid motherboard specs found in build" });
             return;
        }


        const cacheKey = buildCompatibilityCacheKey(type, motherboard);

        const cached = await CachedQuery.findOne({
            query_type: "compatibility_search",
            query_params: cacheKey,
            timestamp: { $gte: new Date(Date.now() - CACHE_EXPIRY_MS) }
        }).lean();

        if (cached) {
            console.log("⚡ Cache hit (compatibility search)");
            res.json(cached.results);
            return;
        }

        let compatibleComponents = await Component.find(query).lean() as unknown as IComponent[];

        const checker = new CompatibilityChecker([]);

        switch (type) {
            case "RAM":
                compatibleComponents = checker.getCompatibleRAM(motherboard as IComponent, compatibleComponents);
                break;
                // case "Storage":
                //     if (!motherboard) {
                //         res.status(400).json({ message: "Motherboard is null" });
                //         return;
                //     }
                //     console.log("📦 Storage Filtering — Mobo Specs:", motherboard.specs);
                //     compatibleComponents = checker.getCompatibleStorage(motherboard as IComponent, compatibleComponents);
                //     console.log("📦 Compatible Storage Found:", compatibleComponents.length);
                //     break;
            case "CPU":
                compatibleComponents = checker.getCompatibleCPUs(motherboard as IComponent, compatibleComponents);
                break;
            case "Case":
            case "PC Case":
                compatibleComponents = checker.getCompatibleCases(motherboard as IComponent, compatibleComponents);
                break;
        }

        await CachedQuery.create({
            query_type: "compatibility_search",
            query_params: cacheKey,
            results: compatibleComponents
        });
        

        res.json(compatibleComponents);
    } catch (error) {
        console.error("❌ Error in searchComponents:", error);
        res.status(500).json({ message: "Error searching components", error });
    }
};

export const getCompatibleMotherboards = async (req: Request, res: Response): Promise<void> => {
    const sessionId = getSingleQueryValue(req.query.sessionId);

    if (!sessionId) {
        res.status(400).json({ message: "Missing sessionId" });
        return;
    }

    try {
        const sessionBuild = await SessionBuild.findOne({ sessionId });

        if (!sessionBuild) {
            res.status(404).json({ message: "Session not found" });
            return;
        }

        const build = sessionBuild.builds.at(-1);
        if (!build) {
            res.status(404).json({ message: "No build found in session" });
            return;
        }

        const cpuComponent = build.components.find((c: { type: string }) => c.type === "CPU");
        const ramComponent = build.components.find((c: { type: string }) => c.type === "RAM");

        if (!cpuComponent && !ramComponent) {
            res.status(400).json({ message: "No CPU or RAM found in build to determine compatibility" });
            return;
        }

        const fullCPU = cpuComponent ? await Component.findOne({ modelName: cpuComponent.modelName }).lean() : null;
        const fullRAM = ramComponent ? await Component.findOne({ modelName: ramComponent.modelName }).lean() : null;

        let motherboards = await Component.find({ type: "Motherboard" }).lean();

        
        const cpuSocket = getComponentSocket(fullCPU);
        if (cpuSocket) {
            motherboards = motherboards.filter(mb => getComponentSocket(mb) === cpuSocket);
        }

        const ramType = getComponentMemoryType(fullRAM);
        if (ramType) {
            motherboards = motherboards.filter(mb => getComponentMemoryType(mb) === ramType);
        }

        res.status(200).json(motherboards);
    } catch (error) {
        console.error("❌ Error in getCompatibleMotherboards:", error);
        res.status(500).json({ message: "Error fetching compatible motherboards", error });
    }
};



export const searchComponentsWithoutCompatibilty = async (req: Request, res: Response): Promise<void> => {
    const type = getSingleQueryValue(req.query.type);
    const socket = getSingleQueryValue(req.query.socket);
    const memoryType = getSingleQueryValue(req.query.memoryType);
    const brand = getSingleQueryValue(req.query.brand);
    const wattage = parseNonNegativeQueryNumber(req.query.wattage);
    const minPrice = parseNonNegativeQueryNumber(req.query.minPrice);
    const maxPrice = parseNonNegativeQueryNumber(req.query.maxPrice);

    const invalidNumber = [wattage, minPrice, maxPrice].some(
        value => value !== undefined && Number.isNaN(value)
    );

    if (invalidNumber) {
        res.status(400).json({
            message: 'wattage, minPrice and maxPrice must be non-negative numbers',
        });
        return;
    }

    if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) {
        res.status(400).json({ message: 'minPrice cannot be greater than maxPrice' });
        return;
    }

    const query: any = {};
    if (type) query.type = type;
    if (socket) query['specs.socket'] = socket;
    if (memoryType) query['specs.memoryType'] = memoryType;
    if (wattage !== undefined) query['specs.wattage'] = { $gte: wattage };
    if (brand) query.brand = brand;
    if (minPrice !== undefined || maxPrice !== undefined) {
        query.price = {};
        if (minPrice !== undefined) query.price.$gte = minPrice;
        if (maxPrice !== undefined) query.price.$lte = maxPrice;
    }

    try {
        const cachedQuery = await CachedQuery.findOne({
            query_type: 'component_search',
            query_params: query,
            timestamp: { $gte: new Date(Date.now() - CACHE_EXPIRY_MS) },
        }).lean();

        if (cachedQuery) {
            res.json(cachedQuery.results);
            return;
        }

        const components = await Component.find(query).lean();
        await CachedQuery.create({ query_type: 'component_search', query_params: query, results: components });

        res.json(components);
    } catch (error) {
        console.error('❌ Error in searchComponentsWithoutCompatibilty:', error);
        res.status(500).json({ message: 'Error searching components', error });
    }
};

export const addComponent = async (req: Request, res: Response) => {
    try {
        const newComponent = new Component(req.body);
        const savedComponent = await newComponent.save();
        await invalidateComponentCaches();
        res.status(201).json(savedComponent);
    } catch (error) {
        res.status(500).json({ message: 'Error adding component', error });
    }
};

export const updateComponent = async (req: Request, res: Response) => {
    const { id } = req.params;
    const updates = req.body;

    try {
        if (!mongoose.isValidObjectId(id)) {
            res.status(400).json({ message: 'Invalid ObjectId format' });
            return;
        }

        const updatedComponent = await Component.findByIdAndUpdate(id, updates, {
            new: true,
            runValidators: true,
        });
        if (!updatedComponent) {
            res.status(404).json({ message: 'Component not found' });
            return;
        }

        await invalidateComponentCaches();
        res.json(updatedComponent);
    } catch (error) {
        res.status(500).json({ message: 'Error updating component', error });
    }
};

export const deleteComponent = async (req: Request, res: Response) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) {
            res.status(400).json({ message: 'Invalid ObjectId format' });
            return;
        }

        const deletedComponent = await Component.findByIdAndDelete(req.params.id);
        if (!deletedComponent) {
            res.status(404).json({ message: 'Component not found' });
            return;
        }
        await invalidateComponentCaches();
        res.json({ message: 'Component deleted successfully' });
    } catch (error) {
        res.status(500).json({ message: 'Error deleting component', error });
    }
};
