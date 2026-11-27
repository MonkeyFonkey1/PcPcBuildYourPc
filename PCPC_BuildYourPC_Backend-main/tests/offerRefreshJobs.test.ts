import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import * as configModule from '../src/config/env';
import {
    registerOfferRefreshJobs,
    stopOfferRefreshJobs,
    areOfferRefreshJobsRegistered,
    RefreshScheduler,
} from '../src/jobs/offerRefreshJobs';

// Importing the jobs module registers nothing; registration only happens
// through registerOfferRefreshJobs and only when import jobs are enabled.

const originalGetConfig = configModule.getConfig;

interface FakeTask { stop(): void; stopped: boolean; }
function fakeScheduler(record: string[]): RefreshScheduler {
    return (expression: string) => {
        record.push(expression);
        const task: FakeTask = { stopped: false, stop() { task.stopped = true; } };
        return task;
    };
}

afterEach(() => {
    Object.assign(configModule, { getConfig: originalGetConfig });
    stopOfferRefreshJobs();
});

describe('offerRefreshJobs', () => {
    it('does not register anything while import jobs are disabled (default)', () => {
        const calls: string[] = [];
        registerOfferRefreshJobs(fakeScheduler(calls));
        assert.equal(areOfferRefreshJobsRegistered(), false);
        assert.deepEqual(calls, []);
    });

    it('registers the configured cron expression when import jobs are enabled', () => {
        const calls: string[] = [];
        Object.assign(configModule, {
            getConfig: () => ({ ...originalGetConfig(), importJobsEnabled: true, offerRefreshCron: '15 */2 * * *' }),
        });
        registerOfferRefreshJobs(fakeScheduler(calls));
        assert.equal(areOfferRefreshJobsRegistered(), true);
        assert.deepEqual(calls, ['15 */2 * * *']);
    });

    it('registers at most once and stops explicitly', () => {
        const calls: string[] = [];
        const scheduler = fakeScheduler(calls);
        Object.assign(configModule, {
            getConfig: () => ({ ...originalGetConfig(), importJobsEnabled: true }),
        });
        registerOfferRefreshJobs(scheduler);
        registerOfferRefreshJobs(scheduler);
        assert.equal(calls.length, 1);
        stopOfferRefreshJobs();
        assert.equal(areOfferRefreshJobsRegistered(), false);
        // Re-registration after stopping works (shutdown/startup cycles).
        registerOfferRefreshJobs(scheduler);
        assert.equal(calls.length, 2);
    });
});
