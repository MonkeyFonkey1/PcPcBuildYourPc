import { v4 as uuidv4 } from 'uuid';
import { AICompatibilityChecker } from '../domain/compatibility/AICompatibilityChecker';
import { ComponentRecord } from '../domain/compatibility/componentRecord';
import {
    ApplicationError,
    ServiceUnavailableError,
} from '../errors/applicationErrors';
import { OpenAIConfigurationError } from '../integrations/openai/openaiClient';
import {
    getComponentDetails,
    getRecommendedParts,
} from '../integrations/openai/openaiService';
import * as componentRepository from '../repositories/componentRepository';
import * as sessionBuildRepository from '../repositories/sessionBuildRepository';

class CompatibilityIssuesError extends ApplicationError {
    constructor(issues: string[]) {
        super('Compatibility issues found', 400, { issues });
    }
}

export interface AutomaticBuildInput {
    budget: number;
    preferences: string;
    sessionId?: string;
}

export interface AutomaticBuildResult {
    build: {
        buildId: string;
        components: { type: string; modelName: string; price: number }[];
        totalPrice: number;
        createdAt: Date;
        expiresAt: Date;
        aiGenerated: boolean;
    };
    sessionId: string;
}

export async function generateAutomaticBuild(
    input: AutomaticBuildInput
): Promise<AutomaticBuildResult> {
    try {
        const effectiveSessionId = input.sessionId || uuidv4();
        console.log('Session ID used:', effectiveSessionId);

        const recommendedParts = await getRecommendedParts(input.budget, input.preferences);
        const components: ComponentRecord[] = [];

        for (const [type, modelName] of Object.entries(recommendedParts) as [string, string][]) {
            let component = await componentRepository.findOneByModelName(modelName.trim());

            if (!component) {
                console.log(`Fetching details from ChatGPT for ${modelName}...`);
                const newComponentDetails = await getComponentDetails(type, modelName.trim());

                if (newComponentDetails?.modelName) {
                    // Trust model: GPT-sourced facts enter the catalogue as
                    // unverified AI data. They must never become apparently
                    // verified RON retailer offers (Chapter 5 importers only).
                    component = await componentRepository.create({
                        ...newComponentDetails,
                        provenance: {
                            sourceType: 'ai_generated',
                            reviewStatus: 'unverified',
                            corrections: [],
                        },
                    });
                } else {
                    throw new Error(`Failed to retrieve details for ${modelName}`);
                }
            }

            if (component) components.push(component);
        }

        const checker = new AICompatibilityChecker(components);
        const compatibilityIssues = checker.validate();

        if (compatibilityIssues.length > 0) {
            throw new CompatibilityIssuesError(compatibilityIssues);
        }

        const totalPrice = components.reduce((sum, comp) => sum + (comp.price || 0), 0);

        const newBuild = {
            buildId: `build_${Date.now()}`,
            components: components.map(comp => ({ type: comp.type, modelName: comp.modelName, price: comp.price })),
            totalPrice,
            createdAt: new Date(),
            expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
            aiGenerated: true,
        };

        await sessionBuildRepository.upsertAndSaveBuilds(effectiveSessionId, builds => {
            builds.push(newBuild);
        });

        return { build: newBuild, sessionId: effectiveSessionId };
    } catch (error) {
        if (error instanceof OpenAIConfigurationError) {
            throw new ServiceUnavailableError('AI build generation is temporarily unavailable');
        }
        if (error instanceof ApplicationError) {
            throw error;
        }
        console.error('❌ Error generating automatic build:', error);
        throw new ApplicationError('Failed to generate automatic build', 500);
    }
}
