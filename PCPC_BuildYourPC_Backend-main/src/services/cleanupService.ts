import * as cachedQueryRepository from '../repositories/cachedQueryRepository';
import * as sessionBuildRepository from '../repositories/sessionBuildRepository';

// Orchestrates cleanup workflows; all database operations live in repositories.

export async function cleanupExpiredSessions(): Promise<void> {
    const result = await sessionBuildRepository.deleteExpiredSessions(new Date());
    // Per-build expiry (Chapter 7, decision D15): only unsaved drafts expire;
    // sessions left with zero builds are removed entirely.
    console.log(
        `🗑️ Cleanup removed expired drafts from ${result.sessionsWithExpiredBuilds} sessions ` +
        `and deleted ${result.sessionsDeleted} empty sessions`
    );
}

export async function cleanupOldCachedQueries(): Promise<void> {
    const deleted = await cachedQueryRepository.deleteOlderThan(
        new Date(Date.now() - 24 * 60 * 60 * 1000) // 24 hours
    );
    console.log(`🗑️ Deleted ${deleted} old cached queries`);
}
