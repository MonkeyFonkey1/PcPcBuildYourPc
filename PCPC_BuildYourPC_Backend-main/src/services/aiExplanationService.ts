// Selection explanation service (Chapter 9 prompt 3).
//
// Builds the deterministic, user-facing explanation of a quoted candidate
// from server-owned facts only: the signed quote's own parts and prices plus
// the catalogue records those parts refer to. Ranking evidence reuses the
// Chapter 8 domain functions (upgradability facts, documented evidence gaps)
// so the explanation can never claim a benchmark or noise measurement the
// catalogue does not have.

import { formatBani } from '../domain/catalog/money';
import {
    RANKING_PRIORITIES,
    RankingPriority,
    hasFullUpgradabilityEvidence,
    rankingGapExplanation,
    upgradabilityEvidence,
    upgradabilityRankingReason,
} from '../domain/builds/buildRanking';
import * as componentRepository from '../repositories/componentRepository';
import { canonicalCategory } from '../domain/catalog/categorySpecs';

// The quote stores requirements as plain strings (they are bound at
// selection time); priorities are filtered against the server vocabulary
// before any evidence function sees them.
export interface ExplanationQuoteData {
    budgetBani: number;
    requirements?: {
        profile?: string;
        priorities?: string[];
        lockedComponentIds?: string[];
    };
    components: { componentId: string; offerId: string; priceBani: number }[];
}

export interface SelectionExplanation {
    facts: string[];
    summary: string;
}

export async function explainQuotedBuild(quote: ExplanationQuoteData): Promise<SelectionExplanation> {
    const componentIds = quote.components.map(part => part.componentId);
    const records = await Promise.all(componentIds.map(id => componentRepository.findById(id)));
    const recordById = new Map<string, Awaited<ReturnType<typeof componentRepository.findById>>>();
    componentIds.forEach((id, index) => recordById.set(id, records[index]));

    const facts: string[] = [];
    for (const part of quote.components) {
        const record = recordById.get(part.componentId);
        const category = record ? canonicalCategory(record.type) ?? 'Part' : 'Part';
        const name = record?.modelName ?? 'a catalogue part';
        const locked = quote.requirements?.lockedComponentIds?.includes(part.componentId);
        facts.push(`${category}: ${name} for ${formatBani(part.priceBani)} RON${locked ? ' (locked by you)' : ''}.`);
    }
    const totalBani = quote.components.reduce((sum, part) => sum + part.priceBani, 0);
    facts.push(`Total parts price: ${formatBani(totalBani)} RON out of your ${formatBani(quote.budgetBani)} RON budget (${formatBani(Math.max(0, quote.budgetBani - totalBani))} RON left).`);
    if (quote.requirements?.profile !== undefined) {
        facts.push(`Chosen usage profile: ${quote.requirements.profile}.`);
    }
    const priorities = (quote.requirements?.priorities ?? []).filter(
        (priority): priority is RankingPriority => (RANKING_PRIORITIES as readonly string[]).includes(priority),
    );
    const componentRecords = records.filter((record): record is NonNullable<typeof record> => record !== null);
    for (const priority of priorities) {
        if (priority === 'performance' || priority === 'quietness') {
            const gap = rankingGapExplanation(priority);
            if (gap) facts.push(gap.charAt(0).toUpperCase() + gap.slice(1) + '.');
        } else if (priority === 'upgradability') {
            const evidence = upgradabilityEvidence(componentRecords);
            if (hasFullUpgradabilityEvidence(evidence)) {
                facts.push(upgradabilityRankingReason(evidence));
            } else {
                facts.push("The catalogue does not provide complete expansion evidence for this build.");
            }
        }
        // 'price' is covered by the total-parts-price fact above.
    }

    const summary = `This quote includes ${quote.components.length} catalogue parts for a total of ${formatBani(totalBani)} RON. `
        + `Its budget is ${formatBani(quote.budgetBani)} RON, with ${formatBani(quote.budgetBani - totalBani)} RON left.`;
    return { facts, summary };
}
