import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
    CLEANUP_SCHEDULE,
    CleanupScheduler,
    areCleanupJobsRegistered,
    registerCleanupJobs,
    stopCleanupJobs,
} from '../src/jobs/cleanupJobs';
import * as cleanupService from '../src/services/cleanupService';

// Job lifecycle tests with an injected scheduler; the cleanup service
// functions are patched so no MongoDB instance is required.

const savedCleanup = {
    cleanupOldCachedQueries: (cleanupService as any).cleanupOldCachedQueries,
    cleanupExpiredSessions: (cleanupService as any).cleanupExpiredSessions,
};

afterEach(() => {
    (cleanupService as any).cleanupOldCachedQueries = savedCleanup.cleanupOldCachedQueries;
    (cleanupService as any).cleanupExpiredSessions = savedCleanup.cleanupExpiredSessions;
    stopCleanupJobs();
});

describe('registerCleanupJobs', () => {
    it('registers exactly one hourly task and reports its state', () => {
        const scheduled: string[] = [];
        const scheduler: CleanupScheduler = (expression) => {
            scheduled.push(expression);
            return { stop() { /* replaced per test */ } };
        };

        registerCleanupJobs(scheduler);
        registerCleanupJobs(scheduler); // idempotent

        assert.deepEqual(scheduled, [CLEANUP_SCHEDULE]);
        assert.equal(CLEANUP_SCHEDULE, '0 * * * *');
        assert.equal(areCleanupJobsRegistered(), true);
    });

    it('survives a failing cleanup run without an unhandled rejection', async () => {
        (cleanupService as any).cleanupOldCachedQueries = async () => {
            throw new Error('database unavailable');
        };

        let handler: (() => void) | null = null;
        const scheduler: CleanupScheduler = (_expression, registeredHandler) => {
            handler = registeredHandler;
            return { stop() { /* no-op */ } };
        };

        registerCleanupJobs(scheduler);
        handler!(); // must not throw synchronously or reject unhandled
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(areCleanupJobsRegistered(), true);
    });

    it('stops the scheduled task and clears the registered state', () => {
        let stopped = false;
        const scheduler: CleanupScheduler = () => ({
            stop() {
                stopped = true;
            },
        });

        registerCleanupJobs(scheduler);
        stopCleanupJobs();

        assert.equal(stopped, true);
        assert.equal(areCleanupJobsRegistered(), false);
    });
});
