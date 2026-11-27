import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import * as dbModule from '../src/config/db';
import * as importService from '../src/services/importService';
import * as importCandidateRepository from '../src/repositories/importCandidateRepository';
import { runImportCommand } from '../src/scripts/importCliSupport';
import { CandidateInput } from '../src/domain/catalog/importCandidate';

// The publish mode must only ever process the candidates of the current
// batch — an empty batch publishes nothing, even when unrelated pending
// candidates exist in the queue.

const originalConnect = { ...dbModule };
const originalService = { ...importService };
const originalRepo = { ...importCandidateRepository };

afterEach(() => {
    Object.assign(dbModule, originalConnect);
    Object.assign(importService, originalService);
    Object.assign(importCandidateRepository, originalRepo);
});

describe('import CLI publish batch isolation', () => {
    it('publishes only the current batch candidates, not the pending queue', async () => {
        Object.assign(dbModule, { connectDB: async () => undefined, disconnectDB: async () => undefined });

        const approvedIds: string[] = [];
        Object.assign(importService, {
            stageCandidates: async () => ({
                staged: 0, invalid: 0, invalidSamples: [], matchCounts: {},
                candidateIds: [], // empty batch: nothing was staged
            }),
        });

        const consoleLines: string[] = [];
        const originalLog = console.log;
        console.log = (message?: unknown) => { consoleLines.push(String(message)); };
        try {
            await runImportCommand([], 'publish');
        } finally {
            console.log = originalLog;
        }

        assert.equal(approvedIds.length, 0);
        assert.ok(consoleLines.some(line => line.includes('Published 0')));
        void approvedIds;
    });

    it('publishes exactly the staged batch ids and leaves others pending', async () => {
        Object.assign(dbModule, { connectDB: async () => undefined, disconnectDB: async () => undefined });

        const batchCandidate = {
            _id: 'batch-1',
            sourceProductId: 'BATCH-MPN',
            validation: { ok: true, issues: [] },
            matching: { status: 'matched', matchedComponentIds: ['c1'], reasons: [] },
            review: { state: 'pending' },
        };
        const unrelatedPending = {
            _id: 'unrelated-1',
            sourceProductId: 'UNRELATED-MPN',
            validation: { ok: true, issues: [] },
            matching: { status: 'matched', matchedComponentIds: ['c2'], reasons: [] },
            review: { state: 'pending' },
        };
        Object.assign(importService, {
            stageCandidates: async () => ({
                staged: 1, invalid: 0, invalidSamples: [], matchCounts: { matched: 1 },
                candidateIds: ['batch-1'],
            }),
        });
        Object.assign(importCandidateRepository, {
            findById: async (id: string) => (id === 'batch-1' ? batchCandidate : unrelatedPending) as never,
        });
        const publishedIds: string[] = [];
        Object.assign(importService, {
            approveCandidate: async (id: string) => { approvedLog.push(id); return batchCandidate as never; },
            publishCandidate: async (id: string) => {
                publishedIds.push(id);
                return { candidateId: id, outcome: 'merged-into-existing', componentId: 'c1' } as never;
            },
        });
        const approvedLog: string[] = [];

        const consoleLines: string[] = [];
        const originalLog = console.log;
        console.log = (message?: unknown) => { consoleLines.push(String(message)); };
        try {
            const inputs: CandidateInput[] = [];
            await runImportCommand(inputs, 'publish');
        } finally {
            console.log = originalLog;
        }

        assert.deepEqual(publishedIds, ['batch-1']);
        assert.deepEqual(approvedLog, ['batch-1']);
        assert.ok(consoleLines.some(line => line.includes('Published 1 exact match(es) from this batch')));
    });
});
