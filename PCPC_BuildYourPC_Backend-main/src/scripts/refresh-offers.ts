import { connectDB, disconnectDB } from '../config/db';
import { getConfig } from '../config/env';
import { refreshOffers } from '../services/offerRefreshService';

// Offer refresh CLI:
//   npm run refresh:offers                          # every evoMAG offer in the catalogue
//   npm run refresh:offers -- --components id1,id2  # only offers of these components
// Failures preserve the last known price and availability; only attempts and
// successful checks are recorded. This command never registers scheduled jobs.

async function main(): Promise<void> {
    const componentsIndex = process.argv.indexOf('--components');
    const componentIds = componentsIndex >= 0
        ? (process.argv[componentsIndex + 1] ?? '').split(',').map(id => id.trim()).filter(Boolean)
        : undefined;

    if (process.argv.includes('--components') && (!componentIds || componentIds.length === 0)) {
        console.error('--components requires a comma-separated list of component ids');
        process.exitCode = 1;
        return;
    }

    await connectDB();
    try {
        const config = getConfig();
        if (!config.importJobsEnabled) {
            // The CLI refresh is an explicit operator action, allowed even when
            // scheduled jobs stay disabled — note which mode is running.
            console.log('Scheduled import/refresh jobs are disabled; running a one-off refresh.');
        }
        const summary = await refreshOffers(componentIds && componentIds.length > 0 ? componentIds : undefined);
        console.log(JSON.stringify(summary, null, 2));
    } finally {
        await disconnectDB();
    }
}

void main();
