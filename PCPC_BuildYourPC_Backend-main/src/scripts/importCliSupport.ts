import mongoose from 'mongoose';
import { connectDB, disconnectDB } from '../config/db';
import {
    StagingSummary,
    stageCandidates,
    PublishResult,
    publishCandidate,
    approveCandidate,
} from '../services/importService';
import * as importCandidateRepository from '../repositories/importCandidateRepository';
import {
    CandidateInput,
    validateCandidateInput,
} from '../domain/catalog/importCandidate';
import { matchCandidate } from '../domain/catalog/matching';
import * as componentRepository from '../repositories/componentRepository';
import { ApplicationError } from '../errors/applicationErrors';

// Shared behaviour of the import CLI commands. The three levels stay visible
// to the operator: preview reports what WOULD be staged, --stage writes
// pending candidates for review, --publish additionally approves only exact
// matches and publishes them; everything else stays pending for review.

export function printStagingSummary(summary: StagingSummary): void {
    console.log(`Staged ${summary.staged} valid candidate(s), ${summary.invalid} invalid.`);
    const counts = Object.entries(summary.matchCounts);
    if (counts.length > 0) {
        console.log('Match counts:', counts.map(([status, count]) => `${status}=${count}`).join(', '));
    }
    for (const sample of summary.invalidSamples) {
        console.log(`  INVALID ${sample.sourceProductId ?? '(no id)'}: ${sample.issues.join('; ')}`);
    }
}

async function run(action: () => Promise<void>): Promise<void> {
    try {
        await connectDB();
        await action();
    } catch (error) {
        if (error instanceof ApplicationError) {
            console.error(`Command failed: ${error.message}`);
        } else {
            console.error('Command failed:', error);
        }
        process.exitCode = 1;
    } finally {
        await disconnectDB();
    }
}

// Import modes:
// - preview (default): validate + match in memory, write nothing.
// - --stage: write pending candidates to import_candidates.
// - --publish: stage, then approve exact matches and publish them; ambiguous,
//   conflicting and unmatched candidates remain pending for operator review.
export async function runImportCommand(
    candidates: CandidateInput[],
    mode: 'preview' | 'stage' | 'publish'
): Promise<void> {
    if (mode === 'preview') {
        // Preview must truly write nothing: automatic collection/index
        // creation stays off for this process.
        mongoose.set('autoIndex', false);
        mongoose.set('autoCreate', false);
    }
    await run(async () => {
        if (mode === 'preview') {
            const existing = await componentRepository.findAll();
            let valid = 0;
            const matchCounts: Record<string, number> = {};
            for (const input of candidates) {
                const validation = validateCandidateInput(input);
                if (!validation.ok) {
                    console.log(`  INVALID ${input.sourceProductId}: ${validation.issues.join('; ')}`);
                    continue;
                }
                valid += 1;
                if (input.component?.type) {
                    const { specs: _specs, ...identity } = input.component;
                    const status = matchCandidate(
                        identity as Parameters<typeof matchCandidate>[0],
                        existing.map(component => ({
                            _id: String((component as { _id?: unknown })._id ?? ''),
                            type: component.type,
                            brand: component.brand,
                            modelName: component.modelName,
                            mpn: component.mpn,
                            gtin: component.gtin,
                            aliases: component.aliases,
                            provenance: component.provenance,
                        }))
                    ).status;
                    matchCounts[status] = (matchCounts[status] ?? 0) + 1;
                }
            }
            console.log(`PREVIEW: ${valid} valid of ${candidates.length} candidate(s). Nothing was written.`);
            const counts = Object.entries(matchCounts);
            if (counts.length > 0) {
                console.log('Match counts:', counts.map(([status, count]) => `${status}=${count}`).join(', '));
            }
            return;
        }

        const summary = await stageCandidates(candidates);
        printStagingSummary(summary);

        if (mode === 'publish') {
            // Only the candidates this batch staged are eligible: an empty or
            // small batch can never publish unrelated pending queue entries.
            let published = 0;
            let leftForReview = 0;
            for (const candidateId of summary.candidateIds) {
                const candidate = await importCandidateRepository.findById(candidateId);
                if (!candidate) continue;
                if (candidate.matching.status !== 'matched' || !candidate.validation.ok) {
                    leftForReview += 1;
                    console.log(
                        `  left for review: ${candidate.sourceProductId} (match=${candidate.matching.status})`
                    );
                    continue;
                }
                await approveCandidate(candidateId, {
                    operator: 'import-cli',
                    note: 'auto-approved exact match by import:publish',
                });
                const result: PublishResult = await publishCandidate(candidateId);
                if (result.outcome === 'failed') {
                    console.log(`  PUBLISH FAILED ${candidate.sourceProductId}: ${result.error}`);
                } else {
                    published += 1;
                    console.log(
                        `  published ${candidate.sourceProductId} -> ${result.outcome}` +
                        (result.componentId ? ` (${result.componentId})` : '')
                    );
                }
            }
            console.log(
                `Published ${published} exact match(es) from this batch; ${leftForReview} batch candidate(s) left for review.`
            );
        }
    });
}
