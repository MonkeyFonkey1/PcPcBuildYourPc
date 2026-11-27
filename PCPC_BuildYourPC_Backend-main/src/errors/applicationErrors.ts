// Focused application errors. Services raise these instead of encoding
// outcomes as HTTP responses; the controller boundary maps them to responses.
export class ApplicationError extends Error {
    readonly statusCode: number;
    readonly payload?: Record<string, unknown>;

    constructor(message: string, statusCode = 500, payload?: Record<string, unknown>) {
        super(message);
        this.name = new.target.name;
        this.statusCode = statusCode;
        this.payload = payload;
    }
}

export class BadRequestError extends ApplicationError {
    constructor(message: string, payload?: Record<string, unknown>) {
        super(message, 400, payload);
    }
}

export class ValidationError extends BadRequestError {
    constructor(message: string, details: unknown) {
        super(message, { details });
    }
}

export class NotFoundError extends ApplicationError {
    constructor(message: string, payload?: Record<string, unknown>) {
        super(message, 404, payload);
    }
}

export class ServiceUnavailableError extends ApplicationError {
    constructor(message: string) {
        super(message, 503);
    }
}
