// AI intake contract (Chapter 9 prompt 1, D10).
//
// Pure domain: the shared request and outcome shapes for turning free text
// and clarification replies into an editable Chapter 8 requirements
// proposal, plus the validators every producer must pass. The provider
// adapter (later prompt) parses model output through
// `validateProviderIntakeOutcome` before anything reaches a caller, so
// model responses are always untrusted input here.
//
// What a proposal may contain is deliberately narrow: a budget in positive
// integer RON bani, an optional supported usage profile and an ordered,
// duplicate-free list of supported priorities. Session ids, component ids,
// lock ownership, solver controls, prices and quotes are never part of a
// proposal — unknown fields are rejected, not ignored. The user confirms
// the budget explicitly in the UI before a proposal is applied, and no
// foreign-currency amount is ever converted: a proposal carries bani or
// the intake asks.

import { RankingPriority, RANKING_PRIORITIES, isRankingPriority } from '../builds/buildRanking';
import { UsageProfile, SUPPORTED_PROFILES } from '../builds/usageProfiles';

export type { RankingPriority, UsageProfile };
export { RANKING_PRIORITIES, SUPPORTED_PROFILES };

// Bounded interaction. These limits cap what a caller may send and what a
// provider may return; the HTTP boundary (later prompt) enforces them again.
export const AI_INTAKE_LIMITS = {
    // Free text per turn.
    messageMaxLength: 1000,
    // Clarification answers per request and their length.
    maxAnswers: 3,
    answerMaxLength: 500,
    // Questions per clarification turn and their length.
    maxQuestions: 3,
    questionMaxLength: 300,
    // Clarification turns before intake stops asking and reports failure.
    maxClarificationTurns: 3,
} as const;

export interface AiConfirmedIntake {
    // The user's budget in integer RON bani (D02). Model output may propose
    // it; the UI must confirm it explicitly before it reaches the selector.
    budgetBani?: number;
    // Set by the UI when the user explicitly confirmed the budget.
    budgetConfirmed?: boolean;
    profile?: UsageProfile;
    // Ordered, duplicate-free; order drives the Chapter 8 lexicographic rank.
    priorities?: RankingPriority[];
}

export interface AiIntakeRequest {
    // The user's free text for this turn.
    message?: string;
    // Fields confirmed on earlier turns, echoed back so nothing is inferred
    // across turns from conversation history.
    confirmed?: AiConfirmedIntake;
    // Replies to the questions of the previous clarification turn.
    answers?: string[];
    continuationId?: string;
}

// The editable Chapter 8 requirements proposal. Deliberately shaped like the
// requirements the automatic-build screen sends: budget plus optional
// profile and priorities. No locks — lock ownership comes only from parts
// the user explicitly selects through the existing catalogue flow.
export interface AiRequirementsProposal {
    budgetBani: number;
    profile?: UsageProfile;
    priorities?: RankingPriority[];
}

export type AiIntakeFailureReason =
    | 'intake_disabled'
    | 'timeout'
    | 'rate_limited'
    | 'provider_error'
    | 'invalid_provider_output'
    | 'clarification_exhausted';

// Outcome discrimination is part of the contract: a ready proposal is
// complete and valid; a clarification asks bounded questions and preserves
// the confirmed fields for the next turn; unavailable and failed are safe
// typed outcomes for a disabled configuration or an unusable provider call.
export type AiIntakeOutcome =
    | {
        status: 'ready';
        proposal: AiRequirementsProposal;
        // Always true: applying a proposal requires an explicit budget
        // confirmation in the UI (D10; the UI work is a later prompt).
        requiresBudgetConfirmation: true;
    }
    | { status: 'clarification'; questions: string[]; confirmed: AiConfirmedIntake; continuationId: string }
    | { status: 'unavailable'; message: string }
    | { status: 'failed'; reason: AiIntakeFailureReason; message: string };

export class AiIntakeInputError extends Error {
    readonly issues: string[];

    constructor(issues: string[]) {
        super(issues.length > 0 ? issues[0] : 'Invalid AI intake input');
        this.name = new.target.name;
        this.issues = issues;
    }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyTrimmed(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0 && value === value.trim();
}

function isPositiveSafeInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function collectUnknownKeys(
    value: Record<string, unknown>,
    allowed: readonly string[],
    label: string,
    issues: string[],
): void {
    for (const key of Object.keys(value)) {
        if (!allowed.includes(key)) {
            issues.push(`${label} has an unexpected field '${key}'`);
        }
    }
}

// Validates the confirmed-fields block echoed by the caller and, bounded and
// redacted, by the provider (the provider may only restate these fields, and
// may not invent ids, locks, prices, quotes or solver controls).
export function validateConfirmedIntake(value: unknown, label = 'confirmed'): AiConfirmedIntake {
    const issues: string[] = [];
    if (value === undefined) return {};
    if (!isPlainObject(value)) {
        throw new AiIntakeInputError([`${label} must be an object`]);
    }
    const allowed = ['budgetBani', 'budgetConfirmed', 'profile', 'priorities'];
    collectUnknownKeys(value, allowed, label, issues);

    const confirmed: AiConfirmedIntake = {};
    if (value.budgetBani !== undefined) {
        if (!isPositiveSafeInteger(value.budgetBani)) {
            issues.push(`${label}.budgetBani must be a positive integer number of bani`);
        } else {
            confirmed.budgetBani = value.budgetBani;
        }
    }
    if (value.budgetConfirmed !== undefined) {
        if (typeof value.budgetConfirmed !== 'boolean') {
            issues.push(`${label}.budgetConfirmed must be a boolean`);
        } else {
            confirmed.budgetConfirmed = value.budgetConfirmed;
        }
    }
    if (value.profile !== undefined) {
        if (!SUPPORTED_PROFILES.includes(value.profile as UsageProfile)) {
            issues.push(
                `${label}.profile '${String(value.profile)}' is not supported; supported profiles: ${SUPPORTED_PROFILES.join(', ')}`,
            );
        } else {
            confirmed.profile = value.profile as UsageProfile;
        }
    }
    if (value.priorities !== undefined) {
        confirmed.priorities = validatePriorities(value.priorities, `${label}.priorities`, issues);
    }
    if (confirmed.budgetConfirmed === true && confirmed.budgetBani === undefined) {
        issues.push(`${label}.budgetConfirmed requires budgetBani`);
    }

    if (issues.length > 0) throw new AiIntakeInputError(issues);
    return confirmed;
}

function validatePriorities(value: unknown, label: string, issues: string[]): RankingPriority[] | undefined {
    if (!Array.isArray(value)) {
        issues.push(`${label} must be an array of supported priorities`);
        return undefined;
    }
    const seen = new Set<string>();
    const priorities: RankingPriority[] = [];
    for (const entry of value) {
        if (!isRankingPriority(entry)) {
            issues.push(
                `${label} contains an unsupported priority '${String(entry)}'; supported priorities: ${RANKING_PRIORITIES.join(', ')}`,
            );
        } else if (seen.has(entry)) {
            issues.push(`${label} repeats '${entry}'`);
        } else {
            seen.add(entry);
            priorities.push(entry);
        }
    }
    return issues.length > 0 ? undefined : priorities;
}

// Validates the caller-supplied intake request (free text, echoed confirmed
// fields and clarification answers) against the bounded contract.
export function validateAiIntakeRequest(value: unknown): AiIntakeRequest {
    if (!isPlainObject(value)) {
        throw new AiIntakeInputError(['the intake request must be an object']);
    }
    const issues: string[] = [];
    collectUnknownKeys(value, ['message', 'confirmed', 'answers', 'continuationId'], 'the intake request', issues);

    const continuationId = value.continuationId;
    if (continuationId !== undefined && (typeof continuationId !== 'string' || !/^[a-f0-9]{64}$/.test(continuationId))) {
        issues.push('continuationId must be a valid intake continuation ID');
    }

    let message: string | undefined;
    if (value.message !== undefined) {
        if (!isNonEmptyTrimmed(value.message) || value.message.length > AI_INTAKE_LIMITS.messageMaxLength) {
            issues.push(`message must be non-empty text of at most ${AI_INTAKE_LIMITS.messageMaxLength} characters`);
        } else {
            message = value.message;
        }
    }

    let confirmed: AiConfirmedIntake | undefined;
    if (value.confirmed !== undefined) {
        try {
            confirmed = validateConfirmedIntake(value.confirmed);
        } catch (error) {
            if (error instanceof AiIntakeInputError) {
                issues.push(...error.issues);
            } else {
                throw error;
            }
        }
    }

    let answers: string[] | undefined;
    if (value.answers !== undefined) {
        if (!Array.isArray(value.answers) || value.answers.length > AI_INTAKE_LIMITS.maxAnswers) {
            issues.push(`answers must be an array of at most ${AI_INTAKE_LIMITS.maxAnswers} replies`);
        } else {
            answers = [];
            value.answers.forEach((entry, index) => {
                if (!isNonEmptyTrimmed(entry) || entry.length > AI_INTAKE_LIMITS.answerMaxLength) {
                    issues.push(`answers[${index}] must be non-empty text of at most ${AI_INTAKE_LIMITS.answerMaxLength} characters`);
                } else {
                    answers!.push(entry);
                }
            });
        }
    }

    if (issues.length > 0) throw new AiIntakeInputError(issues);
    return {
        ...(message !== undefined ? { message } : {}),
        ...(confirmed !== undefined ? { confirmed } : {}),
        ...(answers !== undefined ? { answers } : {}),
        ...(typeof continuationId === 'string' ? { continuationId } : {}),
    };
}

// Validates a model-produced requirements proposal. Allowed fields are
// exactly the Chapter 8 requirements the screen can edit: budget, profile,
// priorities. Anything else (session or component ids, locks, prices,
// quotes, solver controls) is an unexpected field and rejects the output.
export function validateRequirementsProposal(value: unknown, label = 'proposal'): AiRequirementsProposal {
    if (!isPlainObject(value)) {
        throw new AiIntakeInputError([`${label} must be an object`]);
    }
    const issues: string[] = [];
    collectUnknownKeys(value, ['budgetBani', 'profile', 'priorities'], label, issues);

    let budgetBani: number | undefined;
    if (value.budgetBani === undefined) {
        issues.push(`${label}.budgetBani is required and must be a positive integer number of bani`);
    } else if (!isPositiveSafeInteger(value.budgetBani)) {
        issues.push(`${label}.budgetBani must be a positive integer number of bani`);
    } else {
        budgetBani = value.budgetBani;
    }

    let profile: UsageProfile | undefined;
    if (value.profile !== undefined) {
        if (!SUPPORTED_PROFILES.includes(value.profile as UsageProfile)) {
            issues.push(
                `${label}.profile '${String(value.profile)}' is not supported; supported profiles: ${SUPPORTED_PROFILES.join(', ')}`,
            );
        } else {
            profile = value.profile as UsageProfile;
        }
    }

    let priorities: RankingPriority[] | undefined;
    if (value.priorities !== undefined) {
        priorities = validatePriorities(value.priorities, `${label}.priorities`, issues);
    }

    if (issues.length > 0) throw new AiIntakeInputError(issues);
    return {
        budgetBani: budgetBani!,
        ...(profile !== undefined ? { profile } : {}),
        ...(priorities !== undefined ? { priorities } : {}),
    };
}

// Validates a model-produced intake outcome. The provider may return a ready
// proposal or a clarification with bounded questions; anything else is
// unusable output and the caller reports 'failed' with reason
// 'invalid_provider_output'.
type ProviderIntakeOutcome = Extract<AiIntakeOutcome, { status: 'ready' }>
    | { status: 'clarification'; questions: string[] };

export function validateProviderIntakeOutcome(value: unknown): ProviderIntakeOutcome {
    if (!isPlainObject(value)) {
        throw new AiIntakeInputError(['the provider outcome must be an object']);
    }

    if (value.status === 'ready') {
        const issues: string[] = [];
        collectUnknownKeys(value, ['status', 'requirements'], 'outcome', issues);
        if (issues.length > 0) throw new AiIntakeInputError(issues);
        const proposal = validateRequirementsProposal(value.requirements, 'outcome.requirements');
        return { status: 'ready', proposal, requiresBudgetConfirmation: true };
    }

    if (value.status === 'clarification') {
        const issues: string[] = [];
        collectUnknownKeys(value, ['status', 'questions'], 'outcome', issues);
        let questions: string[] | undefined;
        if (!Array.isArray(value.questions)
            || value.questions.length === 0
            || value.questions.length > AI_INTAKE_LIMITS.maxQuestions) {
            issues.push(`outcome.questions must be an array of 1 to ${AI_INTAKE_LIMITS.maxQuestions} questions`);
        } else {
            questions = [];
            value.questions.forEach((entry, index) => {
                if (!isNonEmptyTrimmed(entry) || entry.length > AI_INTAKE_LIMITS.questionMaxLength) {
                    issues.push(`outcome.questions[${index}] must be non-empty text of at most ${AI_INTAKE_LIMITS.questionMaxLength} characters`);
                } else {
                    questions!.push(entry);
                }
            });
        }
        if (issues.length > 0) throw new AiIntakeInputError(issues);
        return { status: 'clarification', questions: questions! };
    }

    throw new AiIntakeInputError([
        `outcome.status '${String(value.status)}' is not a provider outcome; expected 'ready' or 'clarification'`,
    ]);
}
