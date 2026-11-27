import { connectDB, disconnectDB } from '../config/db';
import { ApplicationError } from '../errors/applicationErrors';
import {
    listCandidatesNeedingReview,
    inspectCandidate,
    approveCandidate,
    rejectCandidate,
    publishCandidate,
    resolveConflict,
} from '../services/importService';

// Candidate review CLI:
//   npm run import:review -- list
//   npm run import:review -- show <candidateId>
//   npm run import:review -- approve <candidateId> [--link-to <componentId>] [--note "..."]
//   npm run import:review -- reject <candidateId> <reason...>
//   npm run import:review -- publish [candidateId]
//   npm run import:review -- resolve <candidateId> <field> <keep|import> [--note "..."]

function usage(): void {
    console.error(
        'Usage: npm run import:review -- list | show <id> | approve <id> [--link-to <componentId>] [--note "..."] | ' +
        'reject <id> <reason> | publish [id] | resolve <id> <field> <keep|import> [--note "..."]'
    );
}

function shortCandidate(candidate: {
    _id: unknown; sourceType: string; sourceProductId: string; validation: { ok: boolean };
    matching: { status: string; matchedComponentIds: string[] }; review: { state: string };
}): string {
    const match = candidate.matching.status === 'matched'
        ? candidate.matching.matchedComponentIds.join(',')
        : candidate.matching.status;
    return `${String(candidate._id)}  ${candidate.sourceType}/${candidate.sourceProductId}  ` +
        `validation=${candidate.validation.ok ? 'ok' : 'INVALID'}  match=${match}  state=${candidate.review.state}`;
}

async function main(): Promise<void> {
    const [command, first, ...rest] = process.argv.slice(2);
    if (!command) {
        usage();
        process.exitCode = 1;
        return;
    }

    await connectDB();
    try {
        switch (command) {
            case 'list': {
                const candidates = await listCandidatesNeedingReview();
                if (candidates.length === 0) {
                    console.log('No candidates need review.');
                    return;
                }
                for (const candidate of candidates) {
                    console.log(shortCandidate(candidate));
                }
                return;
            }
            case 'show': {
                if (!first) throw new ApplicationError('show requires a candidate id', 400);
                const candidate = await inspectCandidate(first);
                console.log(JSON.stringify(candidate, null, 2));
                return;
            }
            case 'approve': {
                if (!first) throw new ApplicationError('approve requires a candidate id', 400);
                const linkIndex = rest.indexOf('--link-to');
                const linkTo = linkIndex >= 0 ? rest[linkIndex + 1] : undefined;
                const noteIndex = rest.indexOf('--note');
                const note = noteIndex >= 0 ? rest[noteIndex + 1] : undefined;
                const approved = await approveCandidate(first, { operator: 'import-review-cli', note, linkToComponentId: linkTo });
                console.log(`Approved: ${shortCandidate(approved)}`);
                return;
            }
            case 'reject': {
                if (!first) throw new ApplicationError('reject requires a candidate id', 400);
                const reason = rest.join(' ') || undefined;
                const rejected = await rejectCandidate(first, { operator: 'import-review-cli', note: reason });
                console.log(`Rejected: ${shortCandidate(rejected)}`);
                return;
            }
            case 'resolve': {
                if (!first || !rest[0] || !rest[1]) {
                    throw new ApplicationError('resolve requires: <candidateId> <field> <keep|import>', 400);
                }
                const decision = rest[1] === 'import' ? 'import' as const : rest[1] === 'keep' ? 'keep' as const : null;
                if (!decision) {
                    throw new ApplicationError('the decision must be "keep" or "import"', 400);
                }
                const noteIndex = rest.indexOf('--note');
                const note = noteIndex >= 0 ? rest[noteIndex + 1] : undefined;
                const resolved = await resolveConflict(first, rest[0], decision, 'import-review-cli', note);
                console.log(`Resolved ${rest[0]} (${decision}): state=${resolved.review.state}, ` +
                    `remaining conflicts=${(resolved.unresolvedConflicts ?? []).length}`);
                return;
            }
            case 'publish': {
                if (first) {
                    const result = await publishCandidate(first);
                    console.log(JSON.stringify(result, null, 2));
                    if (result.outcome === 'failed') process.exitCode = 1;
                    return;
                }
                // Publish every approved candidate, leaving pending ones alone.
                const { findApproved } = await import('../repositories/importCandidateRepository');
                const approved = await findApproved();
                if (approved.length === 0) {
                    console.log('No approved candidates to publish.');
                    return;
                }
                for (const candidate of approved) {
                    const result = await publishCandidate(String(candidate._id));
                    console.log(`${candidate.sourceProductId}: ${result.outcome}${result.error ? ` (${result.error})` : ''}`);
                }
                return;
            }
            default:
                usage();
                process.exitCode = 1;
        }
    } catch (error) {
        console.error(error instanceof ApplicationError ? `Command failed: ${error.message}` : 'Command failed:', error instanceof ApplicationError ? '' : error);
        process.exitCode = 1;
    } finally {
        await disconnectDB();
    }
}

void main();
