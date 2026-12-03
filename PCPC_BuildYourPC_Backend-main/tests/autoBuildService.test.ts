import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it } from 'node:test';
import { ApplicationError, ServiceUnavailableError } from '../src/errors/applicationErrors';
import * as componentRepository from '../src/repositories/componentRepository';
import * as sessionBuildRepository from '../src/repositories/sessionBuildRepository';
import * as openaiService from '../src/integrations/openai/openaiService';
import { generateAutomaticBuild } from '../src/services/autoBuildService';

// Automatic-build workflow tests with patched integration/repository exports.
// The missing-key test exercises the real OpenAI integration boundary and
// therefore makes no external request.

const originalApiKey = process.env.OPENAI_API_KEY;

const savedExports = new WeakMap<Record<string, unknown>, Record<string, unknown>>();
function patch(moduleNamespace: Record<string, unknown>, name: string, value: unknown): void {
    let saved = savedExports.get(moduleNamespace);
    if (!saved) {
        saved = {};
        savedExports.set(moduleNamespace, saved);
    }
    if (!(name in saved)) saved[name] = moduleNamespace[name];
    (moduleNamespace as any)[name] = value;
}

const patchedNamespaces = [
    componentRepository,
    sessionBuildRepository,
    openaiService as unknown as Record<string, unknown>,
];

before(() => {
    delete process.env.OPENAI_API_KEY;
});

after(() => {
    if (originalApiKey === undefined) {
        delete process.env.OPENAI_API_KEY;
    } else {
        process.env.OPENAI_API_KEY = originalApiKey;
    }
});

afterEach(() => {
    for (const namespace of patchedNamespaces) {
        const saved = savedExports.get(namespace);
        if (!saved) continue;
        for (const [name, value] of Object.entries(saved)) {
            (namespace as any)[name] = value;
        }
        savedExports.delete(namespace);
    }
});

describe('generateAutomaticBuild', () => {
    it('returns a temporary-unavailable error without external requests when the OpenAI key is missing', async () => {
        await assert.rejects(
            () => generateAutomaticBuild({ budget: 4000, preferences: 'gaming' }),
            (error: any) => {
                assert.ok(error instanceof ServiceUnavailableError);
                assert.equal(error.statusCode, 503);
                assert.equal(error.message, 'AI build generation is temporarily unavailable');
                return true;
            }
        );
    });

    it('builds a session from recommended parts, validating compatibility', async () => {
        patch(openaiService as any, 'getRecommendedParts', async () => ({
            CPU: 'Test CPU',
            GPU: 'Test GPU',
        }));
        patch(componentRepository as any, 'findOneByModelName', async (modelName: string) => ({
            type: modelName === 'Test CPU' ? 'CPU' : 'GPU',
            modelName,
            price: modelName === 'Test CPU' ? 300 : 700,
            specs: {},
        }));

        let savedBuilds: unknown[] = [];
        let savedSessionId = '';
        patch(sessionBuildRepository as any, 'upsertAndSaveBuilds', async (
            sessionId: string,
            mutate: (builds: unknown[]) => void
        ) => {
            const builds: unknown[] = [];
            mutate(builds);
            savedBuilds = builds;
            savedSessionId = sessionId;
        });

        const result = await generateAutomaticBuild({
            budget: 4000,
            preferences: 'gaming',
            sessionId: 'session-123',
        });

        assert.equal(savedSessionId, 'session-123');
        assert.equal(savedBuilds.length, 1);
        assert.equal(result.sessionId, 'session-123');
        assert.equal(result.build.aiGenerated, true);
        assert.equal(result.build.totalPrice, 1000);
        assert.deepEqual(
            result.build.components.map(c => c.modelName).sort(),
            ['Test CPU', 'Test GPU']
        );
    });

    it('rejects builds with compatibility issues as a bad request', async () => {
        patch(openaiService as any, 'getRecommendedParts', async () => ({
            CPU: 'Test CPU',
            Motherboard: 'Test Board',
        }));
        patch(componentRepository as any, 'findOneByModelName', async (modelName: string) => (
            modelName === 'Test CPU'
                ? { type: 'CPU', modelName, price: 300, specs: { socket: 'LGA1700' } }
                : { type: 'Motherboard', modelName, price: 500, specs: { socket: 'AM5' } }
        ));

        await assert.rejects(
            () => generateAutomaticBuild({ budget: 4000, preferences: 'gaming' }),
            (error: any) => {
                assert.ok(error instanceof ApplicationError);
                assert.equal(error.statusCode, 400);
                assert.equal(error.message, 'Compatibility issues found');
                const payload = error.payload as {
                    issues: string[];
                    report: { overall: string; results: { rule: string }[] };
                };
                assert.equal(payload.issues.length, 1);
                assert.match(payload.issues[0], /lga1700/i);
                assert.match(payload.issues[0], /am5/i);
                assert.equal(payload.report.overall, 'incompatible');
                assert.equal(payload.report.results[0].rule, 'cpu-socket');
                return true;
            }
        );
    });

    it('rejects builds with blocking unknowns as a bad request', async () => {
        patch(openaiService as any, 'getRecommendedParts', async () => ({
            CPU: 'Test CPU',
            Motherboard: 'Test Board',
        }));
        patch(componentRepository as any, 'findOneByModelName', async (modelName: string) => (
            modelName === 'Test CPU'
                ? { type: 'CPU', modelName, price: 300, specs: {} }
                : { type: 'Motherboard', modelName, price: 500, specs: { socket: 'AM5' } }
        ));

        await assert.rejects(
            () => generateAutomaticBuild({ budget: 4000, preferences: 'gaming' }),
            (error: any) => {
                assert.equal(error.statusCode, 400);
                const payload = error.payload as { issues: string[]; report: { overall: string } };
                assert.equal(payload.report.overall, 'unknown');
                assert.ok(payload.issues.length > 0);
                return true;
            }
        );
    });
});
