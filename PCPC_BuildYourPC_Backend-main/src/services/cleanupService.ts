import * as cachedQueryRepository from '../repositories/cachedQueryRepository';
import * as sessionBuildRepository from '../repositories/sessionBuildRepository';

// Orchestrates cleanup workflows; all database operations live in repositories.

export async function cleanupExpiredSessions(): Promise<void> {
    const deleted = await sessionBuildRepository.deleteExpiredSessions(new Date());
    console.log(`🗑️ Deleted ${deleted} expired sessions`);
}

export async function cleanupOldCachedQueries(): Promise<void> {
    const deleted = await cachedQueryRepository.deleteOlderThan(
        new Date(Date.now() - 24 * 60 * 60 * 1000) // 24 hours
    );
    console.log(`🗑️ Deleted ${deleted} old cached queries`);
}
