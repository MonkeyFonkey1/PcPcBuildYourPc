import { BuildCompatibilityReport } from '../domain/compatibility/results';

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

// Raised when a build fails compatibility acceptance (incompatible results,
// or blocking unknowns on the automatic path). Keeps the plain issues array
// for existing frontend contracts and adds the structured engine report
// (rule, status, blocking, explanation, involved).
export class CompatibilityIssuesError extends ApplicationError {
    readonly report: BuildCompatibilityReport;

    constructor(report: BuildCompatibilityReport, blockUnknowns = true) {
        super('Compatibility issues found', 400, {
            issues: report.results
                .filter(result => result.status === 'incompatible'
                    || (blockUnknowns && result.status === 'unknown' && result.blocking))
                .map(result => result.explanation),
            report,
        });
        this.report = report;
    }
}
