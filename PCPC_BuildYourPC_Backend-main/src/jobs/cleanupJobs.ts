import cron from 'node-cron';
import { cleanupExpiredSessions, cleanupOldCachedQueries } from '../services/cleanupService';

// Explicit registration and stopping of scheduled jobs. server.ts calls these;
// importing this module has no side effects.

export const CLEANUP_SCHEDULE = '0 * * * *'; // hourly

export interface CleanupScheduler {
    (expression: string, handler: () => void): { stop(): void };
}

let scheduledTask: { stop(): void } | null = null;

async function runCleanup(): Promise<void> {
    try {
        console.log('⏰ Running hourly session cleanup...');
        await cleanupOldCachedQueries();
        await cleanupExpiredSessions();
    } catch (error) {
        // A failed cleanup run must not become an unhandled rejection.
        console.error('❌ Cleanup job failed:', error);
    }
}

export function registerCleanupJobs(scheduler: CleanupScheduler = cron.schedule): void {
    if (scheduledTask) return;

    scheduledTask = scheduler(CLEANUP_SCHEDULE, () => {
        void runCleanup();
    });
}

export function stopCleanupJobs(): void {
    scheduledTask?.stop();
    scheduledTask = null;
}

export function areCleanupJobsRegistered(): boolean {
    return scheduledTask !== null;
}
