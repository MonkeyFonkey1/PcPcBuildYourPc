import cron from 'node-cron';
import { getConfig } from '../config/env';
import { refreshOffers, isRefreshInProgress } from '../services/offerRefreshService';

// Explicit registration and stopping of the offer-refresh job. server.ts calls
// these; importing this module has no side effects. The job is disabled by
// default: it only registers when IMPORT_JOBS_ENABLED is true, so normal
// tests and application startup never fetch retailer websites.

export const OFFER_REFRESH_SCHEDULE_DEFAULT = '5 * * * *'; // hourly, offset from cleanup

export interface RefreshScheduler {
    (expression: string, handler: () => void): { stop(): void };
}

let scheduledTask: { stop(): void } | null = null;

async function runRefresh(): Promise<void> {
    if (isRefreshInProgress()) {
        // A previous run that overran its interval still owns the lock.
        return;
    }
    try {
        const summary = await refreshOffers();
        console.log(
            `⏰ Offer refresh: ${summary.attempted} attempted, ${summary.refreshed} refreshed, ` +
            `${summary.outOfStock} out of stock, ${summary.missingPrice} without price, ` +
            `${summary.unavailable} unavailable, ${summary.failed} failed, ${summary.skipped} skipped`
        );
    } catch (error) {
        // A failed refresh run must not become an unhandled rejection.
        console.error('❌ Offer refresh job failed:', error);
    }
}

export function registerOfferRefreshJobs(scheduler: RefreshScheduler = cron.schedule): void {
    if (scheduledTask) return;
    if (!getConfig().importJobsEnabled) return; // disabled until explicitly configured

    const expression = getConfig().offerRefreshCron;
    scheduledTask = scheduler(expression, () => {
        void runRefresh();
    });
}

export function stopOfferRefreshJobs(): void {
    scheduledTask?.stop();
    scheduledTask = null;
}

export function areOfferRefreshJobsRegistered(): boolean {
    return scheduledTask !== null;
}
