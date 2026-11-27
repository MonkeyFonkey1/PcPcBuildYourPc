import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import mongoose from 'mongoose';
import { createApp } from '../src/app';

// Importing app.ts must not connect to MongoDB, open a port, register cron
// tasks or install signal handlers — all startup belongs to server.ts.

const listenersBefore = {
    sigterm: process.listenerCount('SIGTERM'),
    sigint: process.listenerCount('SIGINT'),
};

const createdApps = [] as ReturnType<typeof createApp>[];

after(async () => {
    await Promise.all(createdApps.map(app => new Promise<void>(resolve => {
        const server = (app as any).__testServer;
        if (server) server.close(() => resolve());
        else resolve();
    })));
});

describe('createApp', () => {
    it('has no startup side effects when constructed twice', () => {
        const first = createApp();
        const second = createApp();
        createdApps.push(first, second);

        assert.notEqual(first, second);
        assert.equal(mongoose.connection.readyState, 0);
        assert.equal(process.listenerCount('SIGTERM'), listenersBefore.sigterm);
        assert.equal(process.listenerCount('SIGINT'), listenersBefore.sigint);
    });

    it('answers the health endpoint without a database connection', async () => {
        const app = createApp();
        createdApps.push(app);

        const server = app.listen(0);
        (app as any).__testServer = server;
        await new Promise<void>(resolve => server.once('listening', resolve));
        const address = server.address();
        assert.ok(address && typeof address === 'object');
        const port = address.port;

        const response = await fetch(`http://127.0.0.1:${port}/`);
        const body = await response.text();

        assert.equal(response.status, 200);
        assert.equal(body, 'PCPC-Build-Your-PC Backend is Running');
    });
});
