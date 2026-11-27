import assert from 'node:assert/strict';
import http from 'node:http';
import { afterEach, describe, it } from 'node:test';
import { ServerDeps, shutdownServer, startServer } from '../src/server';

const calls: string[] = [];
const fakeDeps = (port = 0): ServerDeps => ({
    port,
    connectDB: async () => { calls.push('connectDB'); },
    disconnectDB: async () => { calls.push('disconnectDB'); },
    registerCleanupJobs: () => { calls.push('registerCleanupJobs'); },
    stopCleanupJobs: () => { calls.push('stopCleanupJobs'); },
});

afterEach(async () => {
    await shutdownServer(fakeDeps());
    calls.length = 0;
});

describe('startServer', () => {
    it('connects the database and registers jobs before listening', async () => {
        const server = await startServer(fakeDeps());
        assert.deepEqual(calls, ['connectDB', 'registerCleanupJobs']);
        assert.equal(server.listening, true);
        const address = server.address();
        assert.ok(address && typeof address === 'object');
        assert.equal((await fetch(`http://127.0.0.1:${address.port}/`)).status, 200);
    });

    it('propagates a database failure and attempts to release a partial connection', async () => {
        const deps = fakeDeps();
        deps.connectDB = async () => { calls.push('connectDB-failed'); throw new Error('connection refused'); };
        await assert.rejects(startServer(deps), /connection refused/);
        assert.deepEqual(calls, ['connectDB-failed', 'disconnectDB']);
    });

    it('rejects a failed port bind and rolls back jobs and database without an uncaught error', async () => {
        const blocker = http.createServer();
        await new Promise<void>(resolve => blocker.listen(0, resolve));
        const address = blocker.address();
        assert.ok(address && typeof address === 'object');
        try {
            await assert.rejects(startServer(fakeDeps(address.port)), { code: 'EADDRINUSE' });
            assert.deepEqual(calls, ['connectDB', 'registerCleanupJobs', 'stopCleanupJobs', 'disconnectDB']);
        } finally { await new Promise<void>(resolve => blocker.close(() => resolve())); }
        // No stale running/starting state may prevent recovery.
        const server = await startServer(fakeDeps());
        assert.equal(server.listening, true);
    });

    it('rolls back partially registered jobs before disconnecting when registration rejects', async () => {
        const deps = fakeDeps();
        deps.registerCleanupJobs = async () => { calls.push('registerCleanupJobs'); throw new Error('scheduler failed'); };
        await assert.rejects(startServer(deps), /scheduler failed/);
        assert.deepEqual(calls, ['connectDB', 'registerCleanupJobs', 'stopCleanupJobs', 'disconnectDB']);
    });

    it('preserves startup and rollback errors while attempting all cleanup', async () => {
        const deps = fakeDeps();
        deps.registerCleanupJobs = () => { throw new Error('scheduler failed'); };
        deps.stopCleanupJobs = () => { calls.push('stopCleanupJobs'); throw new Error('stop failed'); };
        await assert.rejects(startServer(deps), error => {
            assert.ok(error instanceof AggregateError);
            assert.match(String(error.errors[0]), /scheduler failed/);
            assert.ok(error.errors[1] instanceof AggregateError);
            return true;
        });
        assert.deepEqual(calls, ['connectDB', 'stopCleanupJobs', 'disconnectDB']);
    });

    it('refuses a duplicate startup without acquiring another database connection', async () => {
        await startServer(fakeDeps());
        await assert.rejects(startServer(fakeDeps()), /already/);
        assert.equal(calls.filter(call => call === 'connectDB').length, 1);
    });
});

describe('shutdownServer', () => {
    it('stops jobs, closes HTTP and disconnects in order using the acquired dependencies', async () => {
        const deps = fakeDeps();
        let server: http.Server;
        deps.disconnectDB = async () => {
            assert.equal(server.listening, false);
            calls.push('disconnectDB');
        };
        server = await startServer(deps);
        calls.length = 0;
        await shutdownServer();
        assert.deepEqual(calls, ['stopCleanupJobs', 'disconnectDB']);
        await shutdownServer();
        assert.deepEqual(calls, ['stopCleanupJobs', 'disconnectDB']);
    });

    it('closes HTTP and disconnects even when job stopping rejects', async () => {
        const deps = fakeDeps();
        deps.stopCleanupJobs = async () => { calls.push('stopCleanupJobs'); throw new Error('stop failed'); };
        const server = await startServer(deps);
        calls.length = 0;
        await assert.rejects(shutdownServer(), AggregateError);
        assert.equal(server.listening, false);
        assert.deepEqual(calls, ['stopCleanupJobs', 'disconnectDB']);
    });

    it('disconnects even when HTTP close reports an error', async () => {
        const server = await startServer(fakeDeps());
        const close = server.close.bind(server);
        server.close = ((callback: (error?: Error) => void) => close(() => callback(new Error('close failed')))) as typeof server.close;
        calls.length = 0;
        await assert.rejects(shutdownServer(), AggregateError);
        assert.equal(server.listening, false);
        assert.deepEqual(calls, ['stopCleanupJobs', 'disconnectDB']);
    });

    it('waits for pending startup and coalesces repeated shutdown requests', async () => {
        let release!: () => void;
        const connected = new Promise<void>(resolve => { release = resolve; });
        const deps = fakeDeps();
        deps.connectDB = async () => { calls.push('connectDB'); await connected; };
        const startup = startServer(deps);
        const shutdown = shutdownServer();
        assert.deepEqual(calls, ['connectDB']);
        release();
        const server = await startup;
        await Promise.all([shutdown, shutdownServer()]);
        assert.equal(server.listening, false);
        assert.equal(calls.filter(call => call === 'disconnectDB').length, 1);
    });
});
