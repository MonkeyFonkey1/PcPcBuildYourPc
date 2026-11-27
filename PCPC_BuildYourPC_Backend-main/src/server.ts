import http from 'http';
import { createApp } from './app';
import { connectDB, disconnectDB } from './config/db';
import { getConfig } from './config/env';
import { registerCleanupJobs, stopCleanupJobs } from './jobs/cleanupJobs';
import { registerOfferRefreshJobs, stopOfferRefreshJobs } from './jobs/offerRefreshJobs';

export interface ServerDeps {
    port?: number;
    connectDB?: () => Promise<unknown>;
    disconnectDB?: () => Promise<unknown>;
    registerCleanupJobs?: () => void | Promise<void>;
    stopCleanupJobs?: () => void | Promise<void>;
    registerOfferRefreshJobs?: () => void | Promise<void>;
    stopOfferRefreshJobs?: () => void | Promise<void>;
}

interface RunningServer {
    server: http.Server | null;
    databaseAttempted: boolean;
    jobsAttempted: boolean;
    disconnect: () => Promise<unknown>;
    stopJobs: () => void | Promise<void>;
    stopRefreshJobs: () => void | Promise<void>;
}

let running: RunningServer | null = null;
let starting: Promise<http.Server> | null = null;
let stopping: Promise<void> | null = null;

// Every acquired resource gets a cleanup attempt, even when an earlier
// cleanup fails. Keep the original startup error as well as rollback errors.
async function cleanup(state: RunningServer, deps: ServerDeps = {}): Promise<void> {
    const errors: unknown[] = [];
    if (state.jobsAttempted) {
        state.jobsAttempted = false;
        try { await (deps.stopCleanupJobs ?? state.stopJobs)(); }
        catch (error) { errors.push(error); }
        try { await (deps.stopOfferRefreshJobs ?? state.stopRefreshJobs)(); }
        catch (error) { errors.push(error); }
    }
    if (state.server?.listening) {
        const server = state.server;
        try {
            await new Promise<void>((resolve, reject) => {
                server.close(error => error ? reject(error) : resolve());
            });
        } catch (error) { errors.push(error); }
    }
    state.server = null;
    if (state.databaseAttempted) {
        state.databaseAttempted = false;
        try { await (deps.disconnectDB ?? state.disconnect)(); }
        catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'Backend resource cleanup failed');
}

async function start(deps: ServerDeps): Promise<http.Server> {
    const port = deps.port ?? getConfig().port;
    const state: RunningServer = {
        server: null,
        databaseAttempted: false,
        jobsAttempted: false,
        disconnect: deps.disconnectDB ?? disconnectDB,
        stopJobs: deps.stopCleanupJobs ?? stopCleanupJobs,
        stopRefreshJobs: deps.stopOfferRefreshJobs ?? stopOfferRefreshJobs,
    };
    running = state;
    try {
        state.databaseAttempted = true;
        await (deps.connectDB ?? connectDB)();
        const server = http.createServer(createApp());
        state.server = server;
        // Mark before registration so a partially registered scheduler is
        // also stopped if registration throws.
        state.jobsAttempted = true;
        await (deps.registerCleanupJobs ?? registerCleanupJobs)();
        // Disabled by default: a no-op registration unless IMPORT_JOBS_ENABLED.
        await (deps.registerOfferRefreshJobs ?? registerOfferRefreshJobs)();
        await new Promise<void>((resolve, reject) => {
            const failed = (error: Error) => {
                server.off('listening', listening);
                reject(error);
            };
            const listening = () => {
                server.off('error', failed);
                resolve();
            };
            server.once('error', failed);
            server.once('listening', listening);
            try { server.listen(port); }
            catch (error) {
                server.off('error', failed);
                server.off('listening', listening);
                reject(error);
            }
        });
        const address = server.address();
        console.log(`Server running on port ${typeof address === 'object' && address ? address.port : port}`);
        return server;
    } catch (error) {
        try { await cleanup(state); }
        catch (cleanupError) {
            throw new AggregateError([error, cleanupError], 'Backend startup and rollback failed');
        } finally { running = null; }
        throw error;
    }
}

export async function startServer(deps: ServerDeps = {}): Promise<http.Server> {
    if (starting || running || stopping) throw new Error('Backend is already starting, running or stopping');
    starting = start(deps);
    try { return await starting; }
    finally { starting = null; }
}

export async function shutdownServer(deps: ServerDeps = {}): Promise<void> {
    // A signal during connection/startup waits for its acquisition/rollback
    // before cleanup, rather than disconnecting before connect completes.
    if (starting) await starting.catch(() => undefined);
    if (stopping) return stopping;
    if (!running) return;
    const state = running;
    stopping = cleanup(state, deps).finally(() => {
        running = null;
        stopping = null;
    });
    return stopping;
}

function registerSignalHandlers(): void {
    let exiting = false;
    const shutdownAndExit = (): void => {
        if (exiting) return;
        exiting = true;
        void shutdownServer().then(
            () => process.exit(0),
            () => {
                console.error('Backend shutdown failed while releasing resources.');
                process.exit(1);
            }
        );
    };
    process.on('SIGTERM', shutdownAndExit);
    process.on('SIGINT', shutdownAndExit);
}

if (require.main === module) {
    void startServer().catch(() => {
        // Driver/provider error messages may contain connection secrets.
        console.error('Backend startup failed. Check configuration, database availability and the listen port.');
        process.exit(1);
    });
    registerSignalHandlers();
}
