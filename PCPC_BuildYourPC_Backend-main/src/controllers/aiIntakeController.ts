import { Request, Response } from 'express';
import { AiIntakeInputError } from '../domain/ai/intakeContract';
import { BadRequestError } from '../errors/applicationErrors';
import { respondToServiceError } from '../errors/httpMapping';
import { aiIntakeSchema } from '../schemas/aiIntakeSchema';
import { getAiIntakeRuntime, getIntakeRateLimiter } from '../services/aiIntakeRuntime';

// HTTP translation for AI intake (Chapter 9 prompt 3). The endpoint is
// read-only: it never touches sessions, saved builds, the catalogue or the
// selector. Provider calls are rate-limited per caller at this boundary, and
// the outcome is always one of the Prompt 1 safe typed outcomes.
export const submitIntake = async (req: Request, res: Response): Promise<void> => {
    const { error, value } = aiIntakeSchema.validate(req.body);
    if (error) {
        res.status(400).json({ message: error.details[0].message });
        return;
    }

    // All permitted requests share one local ChatGPT plan.
    const decision = getIntakeRateLimiter().check('local-chatgpt-intake');
    if (!decision.allowed) {
        res.status(429).json({
            message: 'Too many AI intake requests. Please wait a moment and try again, or use the structured form.',
            ...(decision.retryAfterSeconds !== undefined ? { retryAfterSeconds: decision.retryAfterSeconds } : {}),
        });
        return;
    }

    try {
        const { intakeService } = getAiIntakeRuntime();
        const outcome = await intakeService.runIntake({
            ...(value.continuationId !== undefined ? { continuationId: value.continuationId } : {}),
            ...(value.message !== undefined ? { message: value.message } : {}),
            ...(value.confirmed !== undefined ? { confirmed: value.confirmed } : {}),
            ...(value.answers !== undefined ? { answers: value.answers } : {}),
        });
        res.status(200).json(outcome);
    } catch (err) {
        if (err instanceof AiIntakeInputError) {
            // The schema already caught malformed input; reaching this means
            // a contract rule the Joi schema does not express (for example
            // duplicate priorities). Same standard 400 handling.
            respondToServiceError(res, new BadRequestError(err.issues[0], { reasons: err.issues }), 'Invalid AI intake request');
            return;
        }
        respondToServiceError(res, err, 'AI intake is not available');
    }
};
