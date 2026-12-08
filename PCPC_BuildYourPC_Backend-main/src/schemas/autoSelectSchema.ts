import Joi from 'joi';
import {
    COMPLETE_PC_CATEGORIES,
    SUPPORTED_PRIORITIES,
    SUPPORTED_PROFILES,
} from '../services/autoSelectService';

// Chapter 8 stage 3: the client sends a budget in integer RON bani. The
// required categories for a complete PC and the search limits are owned by
// the server (autoSelectService), so nothing else is accepted here.
// Stage 4 adds optional structured requirements; the supported profiles and
// priorities are the server's explicit vocabulary, and lock plausibility
// (existence, eligibility, conflicts) is checked by the service against the
// catalogue, not by the schema.
export const autoSelectSchema = Joi.object({
    sessionId: Joi.string().trim().min(1).max(100).optional(),
    budgetBani: Joi.number()
        .integer()
        .min(1)
        .required()
        .messages({
            'number.base': 'budgetBani must be a positive integer number of bani',
            'number.integer': 'budgetBani must be a positive integer number of bani',
            'number.min': 'budgetBani must be a positive integer number of bani',
            'any.required': 'budgetBani is required',
        }),
    requirements: Joi.object({
        profile: Joi.string()
            .valid(...SUPPORTED_PROFILES)
            .messages({
                'any.only': `profile must be one of: ${SUPPORTED_PROFILES.join(', ')}`,            }),
        priorities: Joi.array()
            .items(
                Joi.string()
                    .valid(...SUPPORTED_PRIORITIES)
                    .messages({
                        'any.only': `priorities entries must be one of: ${SUPPORTED_PRIORITIES.join(', ')}`,
                    }),
            )
            .max(SUPPORTED_PRIORITIES.length)
            .messages({
                'array.max': `priorities accepts at most ${SUPPORTED_PRIORITIES.length} entries`,
            }),
        lockedComponentIds: Joi.array()
            .items(Joi.string().trim().min(1).max(100))
            .max(20)
            .messages({
                'array.max': 'at most 20 parts can be locked',
                'string.min': 'lockedComponentIds entries must be non-empty component ids',
            }),
    })
        .unknown(false)
        .optional(),
}).unknown(false);

// The signed quote carries server-owned budget, session, and price context.
export const autoSelectSaveSchema = Joi.object({
    quote: Joi.string().max(8000).required(),
}).unknown(false);

// Stage 4 prompt 3: preview alternatives for exactly one part of a quoted
// candidate. The category must be one of the server-owned complete-PC
// categories; quote authenticity is verified by the controller before the
// service touches the catalogue.
export const autoSelectSwapSchema = Joi.object({
    quote: Joi.string().max(8000).required(),
    category: Joi.string()
        .valid(...COMPLETE_PC_CATEGORIES)
        .required()
        .messages({
            'any.only': `category must be one of: ${COMPLETE_PC_CATEGORIES.join(', ')}`,
        }),
}).unknown(false);
