import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { before, after, describe, it } from 'node:test';
import SessionBuildModel from '../src/models/sessionBuild';
import { appendSelectedBuild, BuildRecord, deleteExpiredSessions } from '../src/repositories/sessionBuildRepository';

// Live verification of the Chapter 7 expiry model (decision D15): only
// UNSAVED drafts expire, saved builds with snapshots are retained, and
// sessions left with zero builds are deleted entirely.
//
// Runs against a DISPOSABLE database (pcpc_session_test), never the owner's
// data. When no MongoDB is reachable the tests skip with an explanation, so
// normal verification without infrastructure still passes.

const DISPOSABLE_URI = process.env.PCPC_TEST_MONGO_URI ?? 'mongodb://127.0.0.1:27017/pcpc_session_test';

// Drop-guard: this test may only ever destroy data in a database whose name
// is explicitly a test database. Anything else aborts before connecting.
const DATABASE_NAME = new URL(DISPOSABLE_URI).pathname.replace(/^\//, '');
if (!/^pcpc_(test|session_test|import_test)/.test(DATABASE_NAME)) {
    throw new Error(
        `PCPC_TEST_MONGO_URI must point at a pcpc_test*/pcpc_session_test*/pcpc_import_test* database; refusing to use "${DATABASE_NAME}"`
    );
}

let mongoAvailable = false;
let connectionError: unknown = null;

function draftDocument(overrides: Record<string, unknown> = {}) {
    return {
        buildId: `draft-${Math.random().toString(36).slice(2, 8)}`,
        components: [{ type: 'CPU', modelName: 'Cleanup CPU', price: 300 }],
        totalPrice: 300,
        createdAt: new Date(),
        expiresAt: new Date(),
        aiGenerated: false,
        status: 'draft',
        ...overrides,
    };
}

function savedBuildDocument(overrides: Record<string, unknown> = {}) {
    return draftDocument({
        ...overrides,
        status: 'saved',
        snapshots: [{
            components: [{
                componentId: '64b0000000000000000000a1',
                type: 'CPU',
                modelName: 'Cleanup CPU',
                price: { amount: 300, currency: 'unknown' },
            }],
            partsTotal: { amount: 300, currency: 'unknown' },
            savedAt: new Date(),
        }],
    });
}

before(async () => {
    try {
        mongoose.set('autoIndex', false);
        await mongoose.connect(DISPOSABLE_URI, { serverSelectionTimeoutMS: 2000 });
        if (mongoose.connection.name !== DATABASE_NAME) {
            throw new Error(`connected to "${mongoose.connection.name}" instead of "${DATABASE_NAME}"`);
        }
        mongoAvailable = true;
        await SessionBuildModel.deleteMany({});
    } catch (error) {
        connectionError = error;
    }
});

after(async () => {
    if (mongoAvailable) {
        await SessionBuildModel.deleteMany({});
    }
    await mongoose.disconnect();
});

describe('session cleanup expiry model (disposable database)', () => {
    it('connects to the disposable database', (t) => {
        if (!mongoAvailable) {
            t.skip(`MongoDB unavailable for session cleanup checks: ${connectionError}`);
            return;
        }
        assert.equal(mongoose.connection.name, DATABASE_NAME);
    });

    it('deletes expired unsaved drafts and the sessions they empty, but keeps saved builds', async (t) => {
        if (!mongoAvailable) { t.skip('MongoDB unavailable'); return; }

        const now = new Date();
        const expired = new Date(now.getTime() - 1000);
        const future = new Date(now.getTime() + 60 * 60 * 1000);

        // Session A: one expired draft and one saved (snapshot-bearing) build
        // with an expired timestamp — only the draft may go.
        await SessionBuildModel.create({
            sessionId: 'cleanup-session-a',
            builds: [
                draftDocument({ expiresAt: expired, snapshots: [{ components: [], partsTotal: null, savedAt: now }] }),
                draftDocument({ expiresAt: expired, status: undefined }),
                savedBuildDocument({ expiresAt: expired }),
            ],
        });

        // Session B: only an expired draft — the whole session must go.
        await SessionBuildModel.create({
            sessionId: 'cleanup-session-b',
            createdAt: new Date(now.getTime() - 48 * 60 * 60 * 1000),
            builds: [draftDocument({ expiresAt: expired })],
        });

        // Session C: only a fresh draft — untouched.
        await SessionBuildModel.create({
            sessionId: 'cleanup-session-c',
            builds: [draftDocument({ expiresAt: future })],
        });

        await SessionBuildModel.create({ sessionId: 'fresh-empty', createdAt: now, builds: [] });
        const result = await deleteExpiredSessions(now);
        assert.equal(result.sessionsWithExpiredBuilds, 2);
        assert.equal(result.sessionsDeleted, 1); // session B emptied out

        const remaining = await SessionBuildModel.find().lean();
        const bySession = new Map(remaining.map(session => [session.sessionId, session]));
        assert.ok(!bySession.has('cleanup-session-b'), 'empty session must be deleted');
        assert.ok(bySession.has('fresh-empty'));
        assert.ok(bySession.has('cleanup-session-c'), 'fresh draft must be kept');

        const sessionA = bySession.get('cleanup-session-a');
        assert.ok(sessionA);
        assert.equal(sessionA.builds.length, 2);
        assert.equal(sessionA.builds[0].status, undefined);
        assert.equal(
            (sessionA.builds[1] as { snapshots?: unknown[] }).snapshots?.length,
            1,
            'the saved build with a snapshot must be retained even when its timestamp passed'
        );
    });

    it('never deletes a saved build through cleanup', async (t) => {
        if (!mongoAvailable) { t.skip('MongoDB unavailable'); return; }

        const now = new Date();
        await SessionBuildModel.create({
            sessionId: 'cleanup-session-d',
            builds: [savedBuildDocument({ expiresAt: new Date(now.getTime() - 1000) })],
        });

        const result = await deleteExpiredSessions(now);
        assert.equal(result.sessionsDeleted, 0);
        const kept = await SessionBuildModel.findOne({ sessionId: 'cleanup-session-d' }).lean();
        assert.ok(kept, 'a session holding only saved builds survives cleanup');
    });
});

describe('automatic selection persistence (disposable database)', () => {
    it('saves one snapshot when concurrent requests retry the same selection', async (t) => {
        if (!mongoAvailable) { t.skip('MongoDB unavailable'); return; }
        await SessionBuildModel.createIndexes();
        const sessionId = new mongoose.Types.ObjectId().toHexString();
        const build = savedBuildDocument({ buildId: 'selection-1' }) as BuildRecord;
        const results = await Promise.all([
            appendSelectedBuild(sessionId, build, true),
            appendSelectedBuild(sessionId, build, true),
            appendSelectedBuild(sessionId, build, true),
        ]);
        assert.ok(results.every(session => session?.builds.length === 1));
        const stored = await SessionBuildModel.findOne({ sessionId }).lean();
        assert.equal(stored?.builds.length, 1);
        assert.deepEqual(stored?.builds[0].snapshots, build.snapshots);
    });
});
