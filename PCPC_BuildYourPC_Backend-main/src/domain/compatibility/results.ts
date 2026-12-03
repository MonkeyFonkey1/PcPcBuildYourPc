// Shared result types for the unified compatibility engine (Chapter 6).
//
// Every rule reports a CheckResult; a build check aggregates them into a
// BuildCompatibilityReport whose overall status is the worst of the results:
// incompatible > unknown (blocking) > unknown > compatible. Rules that do not
// apply to a build contribute no result; an empty report is therefore
// compatible because nothing was contradicted.

export type CheckStatus = 'compatible' | 'incompatible' | 'unknown';

export interface CheckResult {
    // Machine-readable rule identifier, e.g. 'cpu-socket'.
    rule: string;
    status: CheckStatus;
    // Whether an 'unknown' outcome blocks automatic selection. Always false
    // for 'compatible' results; see blockingRules.ts for the policy.
    blocking: boolean;
    // Human-readable explanation built from real model names and values.
    explanation: string;
    // Model names of the components the rule evaluated.
    involved: string[];
}

export interface BuildCompatibilityReport {
    overall: CheckStatus;
    results: CheckResult[];
}

function statusRank(result: CheckResult): number {
    if (result.status === 'incompatible') return 3;
    if (result.status === 'unknown' && result.blocking) return 2;
    if (result.status === 'unknown') return 1;
    return 0;
}

export function aggregateCheckResults(results: CheckResult[]): BuildCompatibilityReport {
    const worst = results.reduce<CheckResult | null>(
        (acc, result) => (acc === null || statusRank(result) > statusRank(acc) ? result : acc),
        null,
    );

    return {
        overall: worst ? worst.status : 'compatible',
        results,
    };
}
