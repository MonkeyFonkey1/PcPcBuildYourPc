import { Response } from 'express';
import { ApplicationError } from './applicationErrors';

// Single place that turns service outcomes into HTTP responses.
// Unexpected errors are logged server-side; their internals (stack traces,
// database details, provider payloads) are never sent to clients.
export function respondToServiceError(
    res: Response,
    error: unknown,
    fallbackMessage: string
): void {
    if (error instanceof ApplicationError) {
        res.status(error.statusCode).json({
            message: error.message,
            ...(error.payload ?? {}),
        });
        return;
    }

    console.error('❌ Unhandled error:', error);
    res.status(500).json({ message: fallbackMessage });
}
