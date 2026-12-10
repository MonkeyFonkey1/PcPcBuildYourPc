import Joi from 'joi';
import { AI_INTAKE_LIMITS } from '../domain/ai/intakeContract';
import { SUPPORTED_PRIORITIES, SUPPORTED_PROFILES } from '../services/autoSelectService';

// HTTP boundary for AI intake (Chapter 9 prompt 3). The request mirrors the
// Prompt 1 domain contract: bounded free text, the confirmed fields from
// earlier turns, the replies to the previous clarification questions and the
// short-lived continuation ID the service issued. Clarification state lives
// server-side; the client only ever echoes the ID it received.
export const aiIntakeSchema = Joi.object({
    continuationId: Joi.string().pattern(/^[a-f0-9]{64}$/).messages({
        'string.pattern.base': 'continuationId must be a valid intake continuation ID',
    }),
    message: Joi.string()
        .trim()
        .min(1)
        .max(AI_INTAKE_LIMITS.messageMaxLength)
        .messages({
            'string.empty': 'message must be non-empty text of at most 1000 characters',
            'string.max': `message must be non-empty text of at most ${AI_INTAKE_LIMITS.messageMaxLength} characters`,
        }),
    confirmed: Joi.object({
        budgetBani: Joi.number().integer().min(1).messages({
            'number.base': 'confirmed.budgetBani must be a positive integer number of bani',
            'number.integer': 'confirmed.budgetBani must be a positive integer number of bani',
            'number.min': 'confirmed.budgetBani must be a positive integer number of bani',
        }),
        budgetConfirmed: Joi.boolean(),
        profile: Joi.string().valid(...SUPPORTED_PROFILES).messages({
            'any.only': `confirmed.profile must be one of: ${SUPPORTED_PROFILES.join(', ')}`,
        }),
        priorities: Joi.array()
            .items(
                Joi.string().valid(...SUPPORTED_PRIORITIES).messages({
                    'any.only': `confirmed.priorities entries must be one of: ${SUPPORTED_PRIORITIES.join(', ')}`,
                }),
            )
            .max(SUPPORTED_PRIORITIES.length)
            .messages({
                'array.max': `confirmed.priorities accepts at most ${SUPPORTED_PRIORITIES.length} entries`,
            }),
    }).unknown(false),
    answers: Joi.array()
        .items(
            Joi.string()
                .trim()
                .min(1)
                .max(AI_INTAKE_LIMITS.answerMaxLength)
                .messages({
                    'string.max': `answers entries must be non-empty text of at most ${AI_INTAKE_LIMITS.answerMaxLength} characters`,
                }),
        )
        .max(AI_INTAKE_LIMITS.maxAnswers)
        .messages({
            'array.max': `answers accepts at most ${AI_INTAKE_LIMITS.maxAnswers} replies`,
        }),
    sessionId: Joi.string().trim().min(1).max(100).optional(),
}).unknown(false);
