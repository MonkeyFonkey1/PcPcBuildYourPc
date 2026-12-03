import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { Request, Response } from 'express';
import * as sessionBuildsController from '../src/controllers/sessionBuildsController';
import { BuildRecord, SessionRecord } from '../src/repositories/sessionBuildRepository';
import * as componentRepository from '../src/repositories/componentRepository';
import * as sessionBuildRepository from '../src/repositories/sessionBuildRepository';
import * as retailerOfferRepository from '../src/repositories/retailerOfferRepository';
import SessionBuildModel from '../src/models/sessionBuild';
import { savedBuildSnapshotsSchema } from '../src/domain/catalog/buildSnapshot';
import { NotFoundError, ValidationError } from '../src/errors/applicationErrors';
import {
    createSession,
    createOrUpdateBuild,
    deleteBuildById,
    getAllBuildsInSession,
    getBuildById,
    getSavedBuildWithCurrentPrices,
    replaceComponentInBuild,
    summarizeSessionBuilds,
    validateSessionBuild,
    validateComponentStepByStep,
} from '../src/services/sessionBuildsService';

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

beforeEach(() => {
    patch(sessionBuildRepository, 'findSession', async () => makeSession());
    patch(retailerOfferRepository, 'findByComponent', async () => []);
});

const patchedNamespaces = [componentRepository, sessionBuildRepository, retailerOfferRepository];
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

function makeSession(overrides: Partial<SessionRecord> = {}): SessionRecord {
    return {
        sessionId: 'session-123',
        builds: [{
            buildId: 'build-1',
            components: [
                { type: 'CPU', modelName: 'Test CPU', price: 300 },
                { type: 'GPU', modelName: 'Test GPU', price: 700 },
            ],
            totalPrice: 1000,
            createdAt: new Date(),
            expiresAt: new Date(),
            aiGenerated: false,
        }],
        ...overrides,
    } as SessionRecord;
}

describe('getBuildById', () => {
    it('throws not-found when the session does not exist', async () => {
        patch(sessionBuildRepository as any, 'findSession', async () => null);

        await assert.rejects(
            () => getBuildById('missing', 'build-1'),
            (error: any) => {
                assert.ok(error instanceof NotFoundError);
                assert.equal(error.statusCode, 404);
                assert.equal(error.message, 'Session not found');
                return true;
            }
        );
    });

    it('throws not-found when the build does not exist in the session', async () => {
        patch(sessionBuildRepository as any, 'findSession', async () => makeSession());

        await assert.rejects(
            () => getBuildById('session-123', 'missing-build'),
            (error: any) => {
                assert.equal(error.statusCode, 404);
                assert.equal(error.message, 'Build not found');
                return true;
            }
        );
    });

    it('returns the requested build', async () => {
        patch(sessionBuildRepository as any, 'findSession', async () => makeSession());

        const build = await getBuildById('session-123', 'build-1');
        assert.equal(build.buildId, 'build-1');
        assert.equal(build.totalPrice, 1000);
    });
});

describe('createOrUpdateBuild', () => {
    it('rejects invalid payloads with a validation error', async () => {
        await assert.rejects(
            () => createOrUpdateBuild({
                components: [{ type: 'CPU', modelName: 'Test CPU', price: 300 }],
                aiGenerated: false,
                buildId: '',
            }),
            (error: any) => {
                assert.ok(error instanceof ValidationError);
                assert.equal(error.statusCode, 400);
                assert.ok(Array.isArray(
                    (error.payload as { details: unknown[] } | undefined)?.details
                ));
                return true;
            }
        );
    });

    it('saves a new build into the session through the repository mutator', async () => {
        let mutatorApplied = false;
        let savedBuilds: BuildRecord[] = [];
        const existingBuild9: Partial<SessionRecord> = {
            builds: [{
                buildId: 'build-9',
                components: [{ type: 'CPU', modelName: 'Old CPU', price: 100 }],
                totalPrice: 100,
                createdAt: new Date(),
                expiresAt: new Date(),
                aiGenerated: false,
            }],
        };
        patch(sessionBuildRepository as any, 'findSession', async () => makeSession(existingBuild9));
        patch(sessionBuildRepository as any, 'updateBuildsIfFound', async (
            sessionId: string,
            mutate: (builds: BuildRecord[]) => void
        ) => {
            const builds: BuildRecord[] = JSON.parse(JSON.stringify(existingBuild9.builds));
            mutate(builds);
            mutatorApplied = true;
            savedBuilds = builds;
            return { sessionId, builds } as unknown as SessionRecord;
        });
        patch(componentRepository as any, 'findByExactModelNames', async () => [
            { type: 'CPU', modelName: 'Test CPU', price: 300, specs: {} },
        ]);

        const session = await createOrUpdateBuild({
            sessionId: 'session-123',
            buildId: 'build-9',
            components: [{ type: 'CPU', modelName: 'Test CPU', price: 300 }],
            aiGenerated: false,
        });

        assert.equal(mutatorApplied, true);
        assert.equal(session.sessionId, 'session-123');
        assert.equal(savedBuilds.length, 1);
        assert.equal(savedBuilds[0].buildId, 'build-9');
        assert.equal(savedBuilds[0].components.length, 1);
        assert.equal(savedBuilds[0].components[0].modelName, 'Test CPU');
        assert.equal(savedBuilds[0].aiGenerated, false);
    });
});

describe('session and draft identity (Chapter 7 stage 1)', () => {
    it('creates an empty session with a server-generated id through the upsert path', async () => {
        let receivedMutator: ((builds: BuildRecord[]) => void) | null = null;
        patch(sessionBuildRepository as any, 'upsertAndSaveBuilds', async (
            sessionId: string,
            mutate: (builds: BuildRecord[]) => void
        ) => {
            receivedMutator = mutate;
            const builds: BuildRecord[] = [];
            mutate(builds);
            return { sessionId, builds } as unknown as SessionRecord;
        });

        const session = await createSession();

        assert.match(session.sessionId, /^[0-9a-f-]{36}$/i);
        assert.deepEqual(session.builds, []);
        assert.ok(receivedMutator);
        // The mutator must be a no-op: creating a session adds no builds.
        assert.doesNotThrow(() => receivedMutator!([]));
    });

    it('generates the buildId server-side when the client supplies none', async () => {
        let savedBuilds: BuildRecord[] = [];
        patch(sessionBuildRepository as any, 'updateBuildsIfFound', async (
            sessionId: string,
            mutate: (builds: BuildRecord[]) => void
        ) => {
            const builds: BuildRecord[] = [];
            mutate(builds);
            savedBuilds = builds;
            return { sessionId, builds } as unknown as SessionRecord;
        });
        patch(componentRepository as any, 'findByExactModelNames', async () => [
            { type: 'CPU', modelName: 'Test CPU', price: 300, specs: {} },
        ]);

        await createOrUpdateBuild({
            sessionId: 'session-123',
            components: [{ type: 'CPU', modelName: 'Test CPU', price: 300 }],
            aiGenerated: false,
        });

        assert.equal(savedBuilds.length, 1);
        assert.match(savedBuilds[0].buildId, /^[0-9a-f-]{36}$/i);
    });

    it('ignores client-supplied totalPrice and timestamps and uses server-computed values', async () => {
        let savedBuilds: BuildRecord[] = [];
        patch(sessionBuildRepository as any, 'updateBuildsIfFound', async (
            sessionId: string,
            mutate: (builds: BuildRecord[]) => void
        ) => {
            const builds: BuildRecord[] = [];
            mutate(builds);
            savedBuilds = builds;
            return { sessionId, builds } as unknown as SessionRecord;
        });
        patch(componentRepository as any, 'findByExactModelNames', async () => [
            { type: 'CPU', modelName: 'Test CPU', price: 300, specs: {} },
            { type: 'GPU', modelName: 'Test GPU', price: 700, specs: {} },
        ]);

        const before = Date.now();
        // Cast: the client may still try to send the legacy fields; the
        // server must ignore them.
        const input = {
            sessionId: 'session-123',
            components: [
                { type: 'CPU', modelName: 'Test CPU', price: 1 },
                { type: 'GPU', modelName: 'Test GPU', price: 2 },
            ],
            aiGenerated: false,
            totalPrice: 999,
            createdAt: new Date('2020-01-01'),
            expiresAt: new Date('2020-01-02'),
        } as any;
        await createOrUpdateBuild(input);
        const after = Date.now();

        assert.equal(savedBuilds[0].totalPrice, 1000);
        assert.ok(savedBuilds[0].createdAt.getTime() >= before);
        assert.ok(savedBuilds[0].createdAt.getTime() <= after);
        assert.equal(
            savedBuilds[0].expiresAt.getTime() - savedBuilds[0].createdAt.getTime(),
            24 * 60 * 60 * 1000
        );
    });

    it('edits an existing buildId in place instead of appending a new draft', async () => {
        const session = makeSession();
        patch(sessionBuildRepository as any, 'findSession', async () => session);
        let savedBuilds: BuildRecord[] = [];
        patch(sessionBuildRepository as any, 'updateBuildsIfFound', async (
            sessionId: string,
            mutate: (builds: BuildRecord[]) => void
        ) => {
            const builds: BuildRecord[] = JSON.parse(JSON.stringify(session.builds));
            mutate(builds);
            savedBuilds = builds;
            return { sessionId, builds } as unknown as SessionRecord;
        });
        patch(componentRepository as any, 'findByExactModelNames', async () => [
            { type: 'CPU', modelName: 'Replacement CPU', price: 450, specs: {} },
        ]);

        await createOrUpdateBuild({
            sessionId: 'session-123',
            buildId: 'build-1',
            components: [{ type: 'CPU', modelName: 'Replacement CPU', price: 450 }],
            aiGenerated: false,
        });

        assert.equal(savedBuilds.length, 1);
        assert.equal(savedBuilds[0].buildId, 'build-1');
        assert.equal(savedBuilds[0].totalPrice, 450);
    });

    it('rejects an unknown buildId in an existing session with not-found', async () => {
        patch(sessionBuildRepository as any, 'findSession', async () => makeSession());

        await assert.rejects(
            () => createOrUpdateBuild({
                sessionId: 'session-123',
                buildId: 'build-does-not-exist',
                components: [{ type: 'CPU', modelName: 'Test CPU', price: 300 }],
                aiGenerated: false,
            }),
            (error: any) => {
                assert.ok(error instanceof NotFoundError);
                assert.equal(error.statusCode, 404);
                assert.equal(error.message, 'Build not found');
                return true;
            }
        );
    });

    it('rejects an edit referencing a session that does not exist', async () => {
        patch(sessionBuildRepository as any, 'findSession', async () => null);

        await assert.rejects(
            () => createOrUpdateBuild({
                sessionId: 'missing',
                buildId: 'build-1',
                components: [{ type: 'CPU', modelName: 'Test CPU', price: 300 }],
                aiGenerated: false,
            }),
            (error: any) => {
                assert.equal(error.statusCode, 404);
                assert.equal(error.message, 'Session not found');
                return true;
            }
        );
    });

    it('falls back to the submitted references for components missing from the catalogue', async () => {
        let savedBuilds: BuildRecord[] = [];
        patch(sessionBuildRepository as any, 'updateBuildsIfFound', async (
            sessionId: string,
            mutate: (builds: BuildRecord[]) => void
        ) => {
            const builds: BuildRecord[] = [];
            mutate(builds);
            savedBuilds = builds;
            return { sessionId, builds } as unknown as SessionRecord;
        });
        patch(componentRepository as any, 'findByExactModelNames', async () => [
            { type: 'CPU', modelName: 'Test CPU', price: 300, specs: { socket: 'AM5' } },
        ]);

        await createOrUpdateBuild({
            sessionId: 'session-123',
            components: [
                { type: 'CPU', modelName: 'Test CPU', price: 1 },
                { type: 'GPU', modelName: 'Ghost GPU', price: 2 },
            ],
            aiGenerated: false,
        });

        // The ghost's price is never fabricated into the total.
        assert.equal(savedBuilds[0].totalPrice, 300);
        const ghost = savedBuilds[0].components.find(c => c.modelName === 'Ghost GPU');
        assert.ok(ghost);
        assert.equal(ghost.price, undefined);
        assert.equal(ghost.specs, undefined);
    });

    it('computes totals with integer-bani arithmetic', async () => {
        let savedBuilds: BuildRecord[] = [];
        patch(sessionBuildRepository as any, 'updateBuildsIfFound', async (
            sessionId: string,
            mutate: (builds: BuildRecord[]) => void
        ) => {
            const builds: BuildRecord[] = [];
            mutate(builds);
            savedBuilds = builds;
            return { sessionId, builds } as unknown as SessionRecord;
        });
        patch(componentRepository as any, 'findByExactModelNames', async () => [
            { type: 'CPU', modelName: 'CPU A', price: 0.1, specs: {} },
            { type: 'GPU', modelName: 'GPU B', price: 0.2, specs: {} },
        ]);

        await createOrUpdateBuild({
            sessionId: 'session-123',
            components: [
                { type: 'CPU', modelName: 'CPU A', price: 0.1 },
                { type: 'GPU', modelName: 'GPU B', price: 0.2 },
            ],
            aiGenerated: false,
        });

        // Float addition would produce 0.30000000000000004.
        assert.equal(savedBuilds[0].totalPrice, 0.3);
    });
});

describe('deleteBuildById', () => {
    it('throws not-found when the session does not exist', async () => {
        patch(sessionBuildRepository as any, 'updateBuildsIfFound', async () => null);

        await assert.rejects(
            () => deleteBuildById('missing', 'build-1'),
            (error: any) => {
                assert.equal(error.statusCode, 404);
                assert.equal(error.message, 'Session not found');
                return true;
            }
        );
    });
});

describe('validateSessionBuild', () => {
    it('reports unavailable catalogue components instead of fabricating them', async () => {
        patch(sessionBuildRepository as any, 'findSession', async () => makeSession());
        patch(componentRepository as any, 'findByExactModelNames', async () => []);

        const result = await validateSessionBuild('session-123', 'build-1');

        assert.deepEqual(result.unavailableComponents.sort(), ['Test CPU', 'Test GPU']);
        assert.ok(result.warnings.some(warning => /not counted in the total/.test(warning)));
    });

    it('throws not-found for an unknown buildId', async () => {
        patch(sessionBuildRepository as any, 'findSession', async () => makeSession());

        await assert.rejects(
            () => validateSessionBuild('session-123', 'missing-build'),
            (error: any) => {
                assert.ok(error instanceof NotFoundError);
                assert.equal(error.statusCode, 404);
                assert.equal(error.message, 'Build not found');
                return true;
            }
        );
    });

    it('returns compatibility issues when every component is present', async () => {
        patch(sessionBuildRepository as any, 'findSession', async () => makeSession());
        patch(componentRepository as any, 'findByExactModelNames', async () => [
            { type: 'CPU', modelName: 'Test CPU', price: 300, specs: {} },
            { type: 'GPU', modelName: 'Test GPU', price: 700, specs: {} },
        ]);

        const result = await validateSessionBuild('session-123', 'build-1');
        assert.ok(Array.isArray(result.issues));
    });

    it('validates one draft independently: an incompatible draft does not block another', async () => {
        const goodDraft = {
            buildId: 'build-good',
            components: [
                { type: 'Motherboard', modelName: 'AM5 Board', price: 500, specs: { socket: 'AM5' } },
                { type: 'CPU', modelName: 'AM5 CPU', price: 300, specs: { socket: 'AM5' } },
            ],
            totalPrice: 800,
            createdAt: new Date(),
            expiresAt: new Date(),
            aiGenerated: false,
        };
        const badDraft = {
            buildId: 'build-bad',
            components: [
                { type: 'Motherboard', modelName: 'AM5 Board', price: 500, specs: { socket: 'AM5' } },
                { type: 'CPU', modelName: 'Intel CPU', price: 300, specs: { socket: 'LGA1700' } },
            ],
            totalPrice: 800,
            createdAt: new Date(),
            expiresAt: new Date(),
            aiGenerated: false,
        };
        const session = { sessionId: 'session-123', builds: [goodDraft, badDraft] } as SessionRecord;
        const stored = [goodDraft.components[0], goodDraft.components[1], badDraft.components[1]];
        patch(sessionBuildRepository as any, 'findSession', async () => session);
        patch(componentRepository as any, 'findByExactModelNames', async () => stored);

        const good = await validateSessionBuild('session-123', 'build-good');
        assert.deepEqual(good.issues, []);

        const bad = await validateSessionBuild('session-123', 'build-bad');
        assert.equal(bad.issues.length, 1);
        assert.match(bad.issues[0], /Intel CPU/);

        // The overview stays honest: per-draft verdicts, never a merged check.
        const summary = await summarizeSessionBuilds('session-123');
        assert.deepEqual(summary.builds.find(b => b.buildId === 'build-good')?.issues, []);
        assert.equal(summary.builds.find(b => b.buildId === 'build-bad')?.issues.length, 1);
    });
});

describe('replaceComponentInBuild', () => {
    const newComponent = { type: 'CPU', modelName: 'New CPU', price: 500, specs: {} };

    it('checks session, build and component in the original order', async () => {
        patch(sessionBuildRepository as any, 'findSession', async () => null);
        patch(componentRepository as any, 'findById', async () => {
            throw new Error('component lookup must not happen before session check');
        });

        await assert.rejects(
            () => replaceComponentInBuild({
                sessionId: 'missing',
                buildId: 'build-1',
                componentType: 'CPU',
                newComponentId: '507f1f77bcf86cd799439011',
            }),
            (error: any) => {
                assert.equal(error.statusCode, 404);
                assert.equal(error.message, 'Session not found');
                return true;
            }
        );
    });

    it('rejects an unknown new component with not-found', async () => {
        patch(sessionBuildRepository as any, 'findSession', async () => makeSession());
        patch(componentRepository as any, 'findById', async () => null);

        await assert.rejects(
            () => replaceComponentInBuild({
                sessionId: 'session-123',
                buildId: 'build-1',
                componentType: 'CPU',
                newComponentId: '507f1f77bcf86cd799439011',
            }),
            (error: any) => {
                assert.equal(error.statusCode, 404);
                assert.equal(error.message, 'New component not found in the database');
                return true;
            }
        );
    });

    it('replaces the component and recalculates the total price', async () => {
        const session = makeSession();
        patch(sessionBuildRepository as any, 'findSession', async () => session);
        patch(componentRepository as any, 'findByExactModelNames', async () => [
            { type: 'CPU', modelName: 'Test CPU', price: 300, specs: {} },
            { type: 'CPU', modelName: 'New CPU', price: 500, specs: {} },
            { type: 'GPU', modelName: 'Test GPU', price: 700, specs: {} },
        ]);

        let mutated: BuildRecord[] = [];
        patch(sessionBuildRepository as any, 'updateBuildsIfFound', async (
            _sessionId: string,
            mutate: (builds: BuildRecord[]) => void | Promise<void>
        ) => {
            mutated = JSON.parse(JSON.stringify(session.builds)) as BuildRecord[];
            await mutate(mutated);
            return { sessionId: 'session-123', builds: mutated } as unknown as SessionRecord;
        });
        patch(componentRepository as any, 'findById', async () => newComponent);

        const { build } = await replaceComponentInBuild({
            sessionId: 'session-123',
            buildId: 'build-1',
            componentType: 'CPU',
            newComponentId: '507f1f77bcf86cd799439011',
        });

        const replaced = build.components.find(c => c.type === 'CPU');
        assert.equal(replaced?.modelName, 'New CPU');
        assert.equal(build.totalPrice, 1200); // 500 (new CPU) + 700 (GPU)
    });

    it('keeps other drafts stored totals untouched when replacing in one draft', async () => {
        const otherDraft = {
            buildId: 'build-2',
            components: [{ type: 'GPU', modelName: 'Test GPU', price: 700 }],
            totalPrice: 700,
            createdAt: new Date(),
            expiresAt: new Date(),
            aiGenerated: false,
        };
        const session = makeSession();
        session.builds.push(otherDraft);
        patch(sessionBuildRepository as any, 'findSession', async () => session);
        patch(componentRepository as any, 'findByExactModelNames', async () => [
            { type: 'CPU', modelName: 'Test CPU', price: 300, specs: {} },
            { type: 'CPU', modelName: 'New CPU', price: 500, specs: {} },
            { type: 'GPU', modelName: 'Test GPU', price: 700, specs: {} },
        ]);

        let mutated: BuildRecord[] = [];
        patch(sessionBuildRepository as any, 'updateBuildsIfFound', async (
            _sessionId: string,
            mutate: (builds: BuildRecord[]) => void | Promise<void>
        ) => {
            mutated = JSON.parse(JSON.stringify(session.builds)) as BuildRecord[];
            await mutate(mutated);
            return { sessionId: 'session-123', builds: mutated } as unknown as SessionRecord;
        });
        patch(componentRepository as any, 'findById', async () => newComponent);

        const { build, unavailableComponents } = await replaceComponentInBuild({
            sessionId: 'session-123',
            buildId: 'build-1',
            componentType: 'CPU',
            newComponentId: '507f1f77bcf86cd799439011',
        });

        assert.equal(build.totalPrice, 1200);
        assert.deepEqual(unavailableComponents, []);
        const untouched = mutated.find(b => b.buildId === 'build-2');
        assert.equal(untouched?.totalPrice, 700);
    });

    it('rejects a replacement that makes the build incompatible before persisting', async () => {
        const session = makeSession();
        session.builds[0].components = [
            { type: 'Motherboard', modelName: 'Test Board', price: 500, specs: { socket: 'AM5' } },
            { type: 'CPU', modelName: 'Old CPU', price: 300, specs: { socket: 'AM5' } },
        ];
        patch(sessionBuildRepository as any, 'findSession', async () => session);
        patch(componentRepository as any, 'findByExactModelNames', async () => [
            { type: 'Motherboard', modelName: 'Test Board', price: 500, specs: { socket: 'AM5' } },
            { type: 'CPU', modelName: 'New CPU', price: 500, specs: { socket: 'LGA1700' } },
        ]);

        let saved = false;
        patch(sessionBuildRepository as any, 'updateBuildsIfFound', async (
            _id: string, mutate: (builds: BuildRecord[]) => Promise<void>
        ) => {
            await mutate(session.builds);
            saved = true;
            return { sessionId: 'session-123', builds: session.builds } as unknown as SessionRecord;
        });
        patch(componentRepository as any, 'findById', async () => (
            { type: 'CPU', modelName: 'New CPU', price: 500, specs: { socket: 'LGA1700' } }
        ));

        await assert.rejects(
            () => replaceComponentInBuild({
                sessionId: 'session-123',
                buildId: 'build-1',
                componentType: 'CPU',
                newComponentId: '507f1f77bcf86cd799439011',
            }),
            (error: any) => {
                assert.equal(error.statusCode, 400);
                assert.equal(error.message, 'Compatibility issues found');
                assert.equal(error.payload.report.overall, 'incompatible');
                assert.equal(error.payload.report.results[0].rule, 'cpu-socket');
                return true;
            }
        );
        assert.equal(saved, false);
    });
});


describe('Chapter 3 review regressions', () => {
    it('uses exact model names only for the step-by-step workflow', async () => {
        const session = makeSession();
        session.builds[0].components[0].modelName = 'CPU (1)';
        patch(sessionBuildRepository, 'findSession', async () => session);
        patch(componentRepository, 'findOneByModelName', async () => ({
            type: 'RAM', modelName: 'New RAM', price: 1, specs: {},
        }));
        let names: string[] = [];
        patch(componentRepository, 'findByExactModelNames', async (received: string[]) => {
            names = received; return [];
        });
        patch(componentRepository, 'findByModelNames', async () => {
            throw new Error('step-by-step must not use the whole-session regex query');
        });
        await validateComponentStepByStep('session-123', 'build-1', 'RAM', 'New RAM');
        assert.deepEqual(names, ['CPU (1)', 'Test GPU']);
    });

    it('rejects replacement if the build disappears before the mutation read', async () => {
        patch(sessionBuildRepository, 'findSession', async () => makeSession());
        patch(componentRepository, 'findById', async () => ({ type: 'CPU', modelName: 'New CPU', price: 500, specs: {} }));
        patch(componentRepository, 'findByExactModelNames', async () => []);
        let saved = false;
        patch(sessionBuildRepository, 'updateBuildsIfFound', async (_id: string, mutate: (builds: BuildRecord[]) => void | Promise<void>) => {
            await mutate([]);
            saved = true;
            return { sessionId: 'session-123', builds: [] };
        });
        await assert.rejects(replaceComponentInBuild({ sessionId: 'session-123', buildId: 'build-1', componentType: 'CPU', newComponentId: 'synthetic' }), error => {
            assert.ok(error instanceof NotFoundError);
            assert.equal(error.statusCode, 404);
            assert.equal(error.message, 'Build not found');
            return true;
        });
        assert.equal(saved, false);
    });

    it('does not return a success result without its build', async () => {
        patch(sessionBuildRepository, 'findSession', async () => makeSession());
        patch(componentRepository, 'findById', async () => ({ type: 'CPU', modelName: 'New CPU', price: 500, specs: {} }));
        patch(componentRepository, 'findByExactModelNames', async () => []);
        patch(sessionBuildRepository, 'updateBuildsIfFound', async () => ({ sessionId: 'session-123', builds: [] }));
        await assert.rejects(replaceComponentInBuild({ sessionId: 'session-123', buildId: 'build-1', componentType: 'CPU', newComponentId: 'synthetic' }), error => {
            assert.ok(error instanceof NotFoundError);
            assert.equal(error.message, 'Build not found');
            return true;
        });
    });
});

describe('Chapter 6 review regressions', () => {
    const board = { type: 'Motherboard', modelName: 'AM5 Board', price: 500, specs: { socket: 'AM5' } };
    const installed = { type: 'CPU', modelName: 'AM5 CPU', price: 300, specs: { socket: 'AM5' } };
    const incompatible = { type: 'CPU', modelName: 'Intel CPU', price: 300, specs: { socket: 'LGA1700' } };

    it('checks a singleton candidate in place of the installed part', async () => {
        const session = makeSession();
        session.builds[0].components = [board, installed];
        patch(sessionBuildRepository, 'findSession', async () => session);
        patch(componentRepository, 'findOneByModelName', async () => incompatible);
        patch(componentRepository, 'findByExactModelNames', async () => [board, installed]);

        const result = await validateComponentStepByStep(session.sessionId, 'build-1', 'CPU', incompatible.modelName);
        assert.match(result.issues[0], /Intel CPU/);
    });

    it('validates builds independently within the same session', async () => {
        const intelBoard = { ...board, modelName: 'Intel Board', specs: { socket: 'LGA1700' } };
        const session = makeSession();
        session.builds[0].components = [board, installed];
        session.builds.push({ ...session.builds[0], buildId: 'build-2', components: [intelBoard, incompatible] });
        patch(sessionBuildRepository, 'findSession', async () => session);
        patch(componentRepository, 'findByExactModelNames', async () => [board, incompatible, intelBoard, installed]);

        // Each draft is compatible on its own (Intel CPU on the Intel board).
        const first = await validateSessionBuild(session.sessionId, 'build-1');
        const second = await validateSessionBuild(session.sessionId, 'build-2');
        assert.deepEqual(first.issues, []);
        assert.deepEqual(second.issues, []);

        const summary = await summarizeSessionBuilds(session.sessionId);
        assert.equal(summary.builds.length, 2);
        assert.ok(summary.builds.every(draft => draft.issues.length === 0));
    });

    it('exposes an unknown BIOS warning in the manual validation response', async () => {
        const session = makeSession();
        session.builds[0].components = [board, installed];
        patch(sessionBuildRepository, 'findSession', async () => session);
        patch(componentRepository, 'findByExactModelNames', async () => [board, installed]);
        let status: number | undefined;
        let body: { message: string; warnings: string[] } | undefined;
        const response = {
            status(code: number) {
                status = code;
                return this;
            },
            json(payload: typeof body) {
                body = payload;
            },
        };

        await sessionBuildsController.validateSessionBuild(
            { params: { sessionId: session.sessionId }, body: { buildId: 'build-1' } } as unknown as Request,
            response as unknown as Response,
        );

        assert.equal(status, 200);
        assert.match(body?.message ?? '', /unverified/);
        assert.match(body?.warnings[0] ?? '', /installed BIOS support/);
    });

    it('rejects an incompatible direct save and lets a BIOS warning through', async () => {
        let saves = 0;
        patch(sessionBuildRepository, 'findSession', async () => makeSession());
        patch(componentRepository, 'findByExactModelNames', async () => [board, installed, incompatible]);
        patch(sessionBuildRepository, 'updateBuildsIfFound', async (_id: string, mutate: (builds: BuildRecord[]) => void) => {
            saves += 1;
            const session = makeSession();
            mutate(session.builds);
            return session;
        });
        const input = {
            sessionId: 'session-123', buildId: 'build-1', aiGenerated: false,
        };
        const reference = ({ type, modelName, price }: typeof board | typeof installed) => ({ type, modelName, price });

        await assert.rejects(createOrUpdateBuild({
            ...input, components: [reference(board), reference(incompatible)],
        }), /Compatibility issues found/);
        assert.equal(saves, 0);

        const saved = await createOrUpdateBuild({
            ...input, components: [reference(board), reference(installed)],
        });
        assert.equal(saves, 1);
        assert.match(saved.warnings[0], /installed BIOS support/);
    });
});

describe('saved-build snapshots (Chapter 7 stage 3)', () => {
    const componentId = '64b0000000000000000000a1';
    const otherComponentId = '64b0000000000000000000a2';
    const offerId = '64b0000000000000000000b2';

    function freshOffer(overrides: Record<string, unknown> = {}) {
        return {
            _id: offerId,
            componentId,
            retailer: 'Evomag',
            retailerProductId: 'EV-1',
            price: { amountBani: 29999, currency: 'RON' },
            availability: 'in_stock',
            collectionState: {
                lastSuccessfulCheckAt: new Date(),
                lastAttemptAt: new Date(),
                lastOutcome: 'success',
            },
            ...overrides,
        };
    }

    function captureSave(existing: BuildRecord[] = []): { savedBuilds: BuildRecord[] } {
        const savedBuilds = [...existing];
        patch(sessionBuildRepository, 'updateBuildsIfFound', async (
            _id: string, mutate: (builds: BuildRecord[]) => void
        ) => {
            mutate(savedBuilds);
            return { sessionId: 'session-123', builds: savedBuilds };
        });
        return { savedBuilds };
    }

    it('writes a snapshot with RON bani amounts and the offer id on save', async () => {
        const { savedBuilds } = captureSave();
        patch(componentRepository, 'findByExactModelNames', async () => [
            { _id: componentId, type: 'CPU', modelName: 'Test CPU', price: 300, specs: {} },
        ]);
        patch(retailerOfferRepository, 'findById', async (received: string) =>
            received === offerId ? freshOffer() : null);

        const result = await createOrUpdateBuild({
            sessionId: 'session-123',
            components: [{ type: 'CPU', modelName: 'Test CPU', price: 300, offerId }],
            aiGenerated: false,
        });

        // The verified fresh offer price is what the total uses.
        assert.equal(result.builds[0].totalPrice, 299.99);
        const snapshots = result.builds[0].snapshots as any[];
        assert.equal(snapshots.length, 1);
        const entry = snapshots[0].components[0];
        assert.equal(entry.componentId, componentId);
        assert.equal(entry.offerId, offerId);
        assert.equal(entry.modelName, 'Test CPU');
        assert.deepEqual(entry.price, { amountBani: 29999, currency: 'RON' });
        assert.deepEqual(snapshots[0].partsTotal, { amountBani: 29999, currency: 'RON' });
        assert.ok(snapshots[0].savedAt instanceof Date);
    });

    it('records an empty revision while retaining already-saved snapshot history', async () => {
        const session = makeSession();
        const original = {
            components: [{ componentId, type: 'CPU', modelName: 'CPU',
                price: { amount: 25, currency: 'unknown' } }],
            partsTotal: { amount: 25, currency: 'unknown' },
            savedAt: new Date('2026-01-01'),
        };
        session.builds[0].snapshots = [original];
        patch(sessionBuildRepository, 'findSession', async () => session);
        captureSave(session.builds);

        const saved = await createOrUpdateBuild({
            sessionId: 'session-123', buildId: 'build-1', components: [], aiGenerated: false,
        });

        const history = saved.builds[0].snapshots as Array<typeof original>;
        assert.equal(history.length, 2);
        assert.equal(history[0], original);
        assert.deepEqual(history[1].components, []);
        assert.equal(history[1].partsTotal, null);
    });

    it('does not use a sold-out or foreign offer as saved price provenance', async () => {
        captureSave();
        patch(componentRepository, 'findByExactModelNames', async () => [
            { _id: componentId, type: 'CPU', modelName: 'Test CPU', price: 300, specs: {} },
        ]);
        patch(retailerOfferRepository, 'findById', async () => freshOffer({ availability: 'out_of_stock' }));

        const saved = await createOrUpdateBuild({
            sessionId: 'session-123', aiGenerated: false,
            components: [{ type: 'CPU', modelName: 'Test CPU', offerId }],
        });

        const [snapshot] = saved.builds[0].snapshots as Array<{ components: Array<{ offerId?: string; price: unknown }> }>;
        assert.equal(snapshot.components[0].offerId, undefined);
        assert.deepEqual(snapshot.components[0].price, { amount: 300, currency: 'unknown' });
    });

    it('keeps legacy amounts as LegacyPrice when no offer is used', async () => {
        const { savedBuilds } = captureSave();
        patch(componentRepository, 'findByExactModelNames', async () => [
            { _id: componentId, type: 'CPU', modelName: 'Test CPU', price: 300, specs: {} },
        ]);
        let offerLookups = 0;
        patch(retailerOfferRepository, 'findById', async () => {
            offerLookups += 1;
            return null;
        });

        const result = await createOrUpdateBuild({
            sessionId: 'session-123',
            components: [{ type: 'CPU', modelName: 'Test CPU', price: 300 }],
            aiGenerated: false,
        });

        // No usable current offer exists and no offer ID was supplied.
        assert.equal(offerLookups, 0);
        assert.equal(result.builds[0].totalPrice, 300);
        const snapshot = (result.builds[0].snapshots as any[])[0];
        assert.equal(snapshot.components[0].offerId, undefined);
        assert.deepEqual(snapshot.components[0].price, { amount: 300, currency: 'unknown' });
        assert.deepEqual(snapshot.partsTotal, { amount: 300, currency: 'unknown' });
    });

    it('appends a snapshot after a component change and never overwrites the old one', async () => {
        const earlierSnapshot = {
            components: [{
                componentId,
                type: 'CPU',
                modelName: 'Test CPU',
                price: { amount: 300, currency: 'unknown' },
            }],
            partsTotal: { amount: 300, currency: 'unknown' },
            savedAt: new Date('2026-01-01T00:00:00Z'),
        };
        const session = makeSession();
        (session.builds[0] as any).snapshots = [earlierSnapshot];
        patch(sessionBuildRepository, 'findSession', async () => session);
        patch(componentRepository, 'findByExactModelNames', async () => [
            { _id: componentId, type: 'CPU', modelName: 'Replacement CPU', price: 450, specs: {} },
        ]);
        const { savedBuilds } = captureSave(session.builds);

        await createOrUpdateBuild({
            sessionId: 'session-123',
            buildId: 'build-1',
            components: [{ type: 'CPU', modelName: 'Replacement CPU', price: 450 }],
            aiGenerated: false,
        });

        const snapshots = savedBuilds[0].snapshots as any[];
        assert.equal(snapshots.length, 2);
        assert.equal(snapshots[0], earlierSnapshot);
        assert.equal(snapshots[1].components[0].modelName, 'Replacement CPU');
        assert.deepEqual(snapshots[1].components[0].price, { amount: 450, currency: 'unknown' });
    });

    it('does not duplicate the snapshot when the draft is saved unchanged', async () => {
        const earlierSnapshot = {
            components: [
                {
                    componentId,
                    type: 'CPU',
                    modelName: 'Test CPU',
                    price: { amount: 300, currency: 'unknown' },
                },
                {
                    componentId: otherComponentId,
                    type: 'GPU',
                    modelName: 'Test GPU',
                    price: { amount: 700, currency: 'unknown' },
                },
            ],
            partsTotal: { amount: 1000, currency: 'unknown' },
            savedAt: new Date('2026-01-01T00:00:00Z'),
        };
        const session = makeSession();
        (session.builds[0] as any).snapshots = [earlierSnapshot];
        patch(sessionBuildRepository, 'findSession', async () => session);
        patch(componentRepository, 'findByExactModelNames', async () => [
            { _id: componentId, type: 'CPU', modelName: 'Test CPU', price: 300, specs: {} },
            { _id: otherComponentId, type: 'GPU', modelName: 'Test GPU', price: 700, specs: {} },
        ]);
        const { savedBuilds } = captureSave(session.builds);

        await createOrUpdateBuild({
            sessionId: 'session-123',
            buildId: 'build-1',
            components: [
                { type: 'CPU', modelName: 'Test CPU', price: 300 },
                { type: 'GPU', modelName: 'Test GPU', price: 700 },
            ],
            aiGenerated: false,
        });

        const snapshots = savedBuilds[0].snapshots as any[];
        assert.equal(snapshots.length, 1);
        assert.equal(snapshots[0], earlierSnapshot);
    });

    it('rejects malformed snapshots at the persistence boundary', () => {
        const malformed = [{
            components: [{
                componentId,
                type: 'CPU',
                modelName: 'Test CPU',
                price: { amount: '300', currency: 'unknown' },
            }],
            partsTotal: null,
            savedAt: new Date(),
        }];
        assert.ok(savedBuildSnapshotsSchema.validate(malformed).error);

        const valid = [{
            components: [{
                componentId,
                type: 'CPU',
                modelName: 'Test CPU',
                price: { amount: 300, currency: 'unknown' },
            }],
            partsTotal: { amount: 300, currency: 'unknown' },
            savedAt: new Date(),
        }];
        assert.equal(savedBuildSnapshotsSchema.validate(valid).error, undefined);

        const rejected = new SessionBuildModel({
            sessionId: 'session-validator',
            builds: [{
                buildId: 'build-1',
                components: [],
                totalPrice: 0,
                createdAt: new Date(),
                expiresAt: new Date(),
                aiGenerated: false,
                snapshots: malformed,
            }],
        });
        const validation = rejected.validateSync();
        assert.ok(validation?.errors['builds.0.snapshots']);

        const accepted = new SessionBuildModel({
            sessionId: 'session-validator',
            builds: [{
                buildId: 'build-1',
                components: [],
                totalPrice: 0,
                createdAt: new Date(),
                expiresAt: new Date(),
                aiGenerated: false,
                snapshots: valid,
            }],
        });
        assert.equal(accepted.validateSync(), undefined);
    });

    it('returns saved prices against current, stale and absent offers', async () => {
        const snapshot = {
            components: [
                {
                    componentId: '64b0000000000000000000c1',
                    type: 'CPU',
                    modelName: 'Fresh CPU',
                    price: { amountBani: 100000, currency: 'RON' },
                },
                {
                    componentId: '64b0000000000000000000c2',
                    type: 'GPU',
                    modelName: 'Stale GPU',
                    price: { amount: 700, currency: 'unknown' },
                },
                {
                    componentId: '64b0000000000000000000c3',
                    type: 'RAM',
                    modelName: 'Absent RAM',
                    price: { amountBani: 5000, currency: 'RON' },
                },
            ],
            partsTotal: { amount: 1070, currency: 'unknown' },
            savedAt: new Date('2026-01-01T00:00:00Z'),
        };
        const session = makeSession();
        (session.builds[0] as any).snapshots = [snapshot];
        patch(sessionBuildRepository, 'findSession', async () => session);
        const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
        patch(retailerOfferRepository, 'findByComponent', async (id: string) => {
            if (id === '64b0000000000000000000c1') {
                return [
                    freshOffer({
                        _id: 'offer-1',
                        componentId: '64b0000000000000000000c1',
                        price: { amountBani: 100000, currency: 'RON' },
                        collectionState: { lastSuccessfulCheckAt: tenDaysAgo, lastAttemptAt: tenDaysAgo, lastOutcome: 'success' },
                    }),
                    freshOffer({
                        _id: 'offer-2',
                        componentId: '64b0000000000000000000c1',
                        price: { amountBani: 90000, currency: 'RON' },
                    }),
                    freshOffer({
                        retailer: 'Sold out',
                        availability: 'out_of_stock',
                        price: { amountBani: 50000, currency: 'RON' },
                    }),
                ];
            }
            if (id === '64b0000000000000000000c2') {
                return [
                    freshOffer({
                        _id: 'offer-3',
                        componentId: '64b0000000000000000000c2',
                        price: { amountBani: 80000, currency: 'RON' },
                        collectionState: { lastSuccessfulCheckAt: tenDaysAgo, lastAttemptAt: tenDaysAgo, lastOutcome: 'success' },
                    }),
                ];
            }
            return [];
        });

        const report = await getSavedBuildWithCurrentPrices('session-123', 'build-1');

        assert.ok(report.snapshot);
        assert.equal(report.snapshot!.savedAt.getTime(), new Date('2026-01-01T00:00:00Z').getTime());
        const [freshComponent, staleComponent, absentComponent] = report.snapshot!.components;
        assert.deepEqual(freshComponent.savedPrice, { amountBani: 100000, currency: 'RON' });
        assert.equal(freshComponent.current.status, 'current');
        // The cheapest fresh offer is the current one; the older price is not used.
        assert.deepEqual(freshComponent.current.price, { amountBani: 90000, currency: 'RON' });
        assert.equal(freshComponent.current.retailer, 'Evomag');
        assert.ok(freshComponent.current.checkedAt);
        assert.equal(staleComponent.current.status, 'stale');
        assert.ok(staleComponent.current.checkedAt);
        assert.equal(absentComponent.current.status, 'unavailable');
    });

    it('reports a null snapshot for builds saved before snapshots existed', async () => {
        patch(sessionBuildRepository, 'findSession', async () => makeSession());

        const report = await getSavedBuildWithCurrentPrices('session-123', 'build-1');

        assert.equal(report.snapshot, null);
    });
});

describe('Chapter 7 stages 1–2 review corrections', () => {
    it('keeps autosaves as drafts and finalizes the same build explicitly', async () => {
        const session = makeSession({ builds: [] });
        patch(sessionBuildRepository, 'findSession', async () => session);
        patch(sessionBuildRepository, 'updateBuildsIfFound', async (
            _id: string, mutate: (builds: BuildRecord[]) => void
        ) => {
            mutate(session.builds);
            return session;
        });
        patch(componentRepository, 'findByExactModelNames', async () => [
            { type: 'CPU', modelName: 'CPU', price: 25, specs: {} },
        ]);
        const selection = {
            sessionId: session.sessionId, components: [{ type: 'CPU', modelName: 'CPU' }], aiGenerated: false,
        };
        const draft = await createOrUpdateBuild({ ...selection, intent: 'draft' });
        assert.equal(draft.builds[0].status, 'draft');
        assert.equal((draft.builds[0].snapshots as unknown[]).length, 1);

        const saved = await createOrUpdateBuild({ ...selection, buildId: draft.buildId, intent: 'save' });
        assert.equal(saved.builds[0].status, 'saved');
        assert.equal(saved.builds.length, 1);
    });

    it('does not recreate a draft deleted between the identity check and the write', async () => {
        patch(sessionBuildRepository, 'updateBuildsIfFound', async (
            _id: string, mutate: (builds: BuildRecord[]) => void
        ) => {
            const builds: BuildRecord[] = [];
            mutate(builds);
            assert.fail('Deleted draft must not be written');
        });
        await assert.rejects(createOrUpdateBuild({
            sessionId: 'session-123', buildId: 'build-1', components: [], aiGenerated: false,
        }), /Build not found/);
    });

    it('rejects an invented session ID when appending a draft', async () => {
        patch(sessionBuildRepository, 'findSession', async () => null);
        await assert.rejects(createOrUpdateBuild({
            sessionId: 'caller-chosen', components: [], aiGenerated: false,
        }), /Session not found/);
    });

    it('reports the projected build when replacing a missing component', async () => {
        const session = makeSession();
        session.builds[0].components = [{ type: 'CPU', modelName: 'Missing CPU' }];
        patch(sessionBuildRepository, 'findSession', async () => session);
        patch(sessionBuildRepository, 'updateBuildsIfFound', async (
            _id: string, mutate: (builds: BuildRecord[]) => Promise<void>
        ) => {
            await mutate(session.builds);
            return session;
        });
        patch(componentRepository, 'findById', async () => ({
            type: 'CPU', modelName: 'Replacement', price: 25, specs: {},
        }));

        const result = await replaceComponentInBuild({
            sessionId: session.sessionId, buildId: 'build-1', componentType: 'CPU', newComponentId: 'replacement',
        });
        assert.deepEqual(result.unavailableComponents, []);
        assert.equal(result.build.totalPrice, 25);
    });

    it('uses a current RON offer with no submitted price and excludes unknown currency', async () => {
        const id = '64b0000000000000000000a1';
        patch(componentRepository, 'findByExactModelNames', async () => [
            { _id: id, type: 'CPU', modelName: 'Offer CPU', specs: {} },
            { type: 'GPU', modelName: 'Legacy GPU', specs: {}, price: 300 },
        ]);
        patch(retailerOfferRepository, 'findByComponent', async () => [{
            _id: '64b0000000000000000000b2', componentId: id,
            price: { amountBani: 25025, currency: 'RON' }, availability: 'in_stock',
            collectionState: { lastSuccessfulCheckAt: new Date() },
        }]);
        patch(sessionBuildRepository, 'updateBuildsIfFound', async (
            _id: string, mutate: (builds: BuildRecord[]) => void
        ) => {
            const session = makeSession({ builds: [] });
            mutate(session.builds);
            return session;
        });

        const saved = await createOrUpdateBuild({
            sessionId: 'session-123', aiGenerated: false,
            components: [{ type: 'CPU', modelName: 'Offer CPU' }, { type: 'GPU', modelName: 'Legacy GPU' }],
        });
        assert.equal(saved.builds[0].totalPrice, 250.25);
        assert.equal(saved.builds[0].components[0].price, 250.25);
        assert.equal(saved.builds[0].components[1].price, undefined);
        assert.match(saved.warnings.join(' '), /Unknown-currency prices/);
    });
});

describe('Chapter 7 stage 4 (expiration, empty drafts, end-to-end flow)', () => {
    it('returns clear non-error responses for reads on an empty session', async () => {
        patch(sessionBuildRepository, 'findSession', async () => (
            { sessionId: 'session-123', builds: [] } as unknown as SessionRecord
        ));

        assert.deepEqual(await getAllBuildsInSession('session-123'), []);
        assert.deepEqual(await summarizeSessionBuilds('session-123'), { builds: [] });
    });

    it('guides an empty draft instead of failing it', async () => {
        const builds: BuildRecord[] = [];
        const sharedSession = { sessionId: 'session-123', builds } as unknown as SessionRecord;
        patch(sessionBuildRepository, 'findSession', async () => sharedSession);
        patch(sessionBuildRepository, 'updateBuildsIfFound', async (
            _id: string, mutate: (builds: BuildRecord[]) => void
        ) => {
            mutate(builds);
            return sharedSession;
        });

        const saved = await createOrUpdateBuild({ sessionId: 'session-123', components: [], aiGenerated: false });
        assert.equal(saved.builds[0].totalPrice, 0);
        assert.match(saved.warnings.join(' '), /Draft has no components yet/);
        assert.deepEqual(saved.missingCategories.sort(), [
            'CPU', 'RAM', 'Motherboard', 'GPU', 'Storage', 'PSU', 'Case', 'CPU Cooler', 'Case Fan',
        ].sort());

        const overview = await summarizeSessionBuilds('session-123');
        assert.equal(overview.builds.length, 1);
        assert.deepEqual(overview.builds[0].issues, []);
        assert.match(overview.builds[0].warnings.join(' '), /Draft has no components yet/);
    });

    it('walks session creation, step validation, save, replace and price comparison', async () => {
        const cpu1 = '64b0000000000000000000c1';
        const cpu2 = '64b0000000000000000000c2';
        const board = '64b0000000000000000000c3';
        const stored = [
            { _id: cpu1, type: 'CPU', modelName: 'Flow CPU', price: 300, specs: { socket: 'AM5' } },
            { _id: cpu2, type: 'CPU', modelName: 'Flow CPU 2', price: 400, specs: { socket: 'AM5' } },
            { _id: board, type: 'Motherboard', modelName: 'Flow Board', price: 500, specs: { socket: 'AM5' } },
        ];
        patch(componentRepository, 'findByExactModelNames', async (names: string[]) =>
            stored.filter(component => names.includes(component.modelName)));
        patch(componentRepository, 'findOneByModelName', async (name: string) =>
            stored.find(component => component.modelName === name) ?? null);
        patch(componentRepository, 'findById', async (id: string) =>
            stored.find(component => component._id === id) ?? null);

        const builds: BuildRecord[] = [];
        patch(sessionBuildRepository, 'upsertAndSaveBuilds', async (
            _id: string, mutate: (builds: BuildRecord[]) => void
        ) => {
            mutate(builds);
            return { sessionId: 'flow-session', builds } as unknown as SessionRecord;
        });
        patch(sessionBuildRepository, 'updateBuildsIfFound', async (
            _id: string, mutate: (builds: BuildRecord[]) => void | Promise<void>
        ) => {
            await mutate(builds);
            return { sessionId: 'flow-session', builds } as unknown as SessionRecord;
        });
        patch(sessionBuildRepository, 'findSession', async () => (
            { sessionId: 'flow-session', builds } as unknown as SessionRecord
        ));

        // 1. A fresh visitor gets an empty server-owned session.
        const session = await createSession();
        assert.deepEqual(session.builds, []);

        // 2. A draft starts with one component, step-validated against it.
        const first = await createOrUpdateBuild({
            sessionId: 'flow-session',
            components: [{ type: 'CPU', modelName: 'Flow CPU', price: 300 }],
            aiGenerated: false,
        });
        const buildId = first.buildId;
        const step = await validateComponentStepByStep('flow-session', buildId, 'Motherboard', 'Flow Board');
        assert.deepEqual(step.issues, []);

        // 3. Draft validation reports what is still missing, without errors.
        const validated = await validateSessionBuild('flow-session', buildId);
        assert.deepEqual(validated.issues, []);
        assert.ok(validated.missingCategories.includes('PSU'));
        assert.ok(!validated.missingCategories.includes('CPU'));

        // 4. Saving the full draft writes a snapshot with the server total.
        const saved = await createOrUpdateBuild({
            sessionId: 'flow-session',
            buildId,
            components: [
                { type: 'CPU', modelName: 'Flow CPU', price: 300 },
                { type: 'Motherboard', modelName: 'Flow Board', price: 500 },
            ],
            aiGenerated: false,
        });
        assert.equal(saved.builds[0].totalPrice, 800);
        const snapshots = saved.builds[0].snapshots as any[];
        assert.equal(snapshots.length, 2); // first persist + full save changed the selection
        assert.equal(snapshots[1].components.length, 2);

        // 5. Replacing the CPU revalidates, recomputes the total and appends.
        const replaced = await replaceComponentInBuild({
            sessionId: 'flow-session', buildId, componentType: 'CPU', newComponentId: cpu2,
        });
        assert.equal(replaced.build.totalPrice, 900);
        const afterReplacement = replaced.build.snapshots as any[];
        assert.equal(afterReplacement.length, 3);
        assert.equal(afterReplacement[1].components.length, 2); // earlier snapshot intact
        assert.deepEqual(afterReplacement[2].partsTotal, { amount: 900, currency: 'unknown' });

        // 6. Saved-versus-current prices report no offers without fabrication.
        const report = await getSavedBuildWithCurrentPrices('flow-session', buildId);
        assert.ok(report.snapshot);
        assert.deepEqual(report.snapshot!.partsTotal, { amount: 900, currency: 'unknown' });
        assert.equal(report.snapshot!.components.length, 2);
        for (const entry of report.snapshot!.components) {
            assert.equal(entry.current.status, 'unavailable');
        }
    });
});

describe('offer-price provenance regressions (Chapter 7)', () => {
    it('never leaks the Mongoose subdocument _id into a SnapshotPrice', async () => {
        // Real retailer_offers documents store price as a Mongoose subdoc;
        // lean reads therefore include an _id on price itself. The snapshot
        // and comparison contracts must carry exactly the two value fields.
        const componentId = '64b0000000000000000000d1';
        const offerId = '64b0000000000000000000d2';
        patch(componentRepository, 'findByExactModelNames', async () => [
            { _id: componentId, type: 'CPU', modelName: 'Offer CPU', specs: {} },
        ]);
        patch(retailerOfferRepository, 'findByComponent', async () => [{
            _id: offerId,
            componentId,
            retailer: 'evomag',
            retailerProductId: 'EV-1',
            price: { amountBani: 229999, currency: 'RON', _id: '64b0000000000000000000d3' } as never,
            availability: 'in_stock',
            collectionState: { lastSuccessfulCheckAt: new Date(), lastAttemptAt: new Date(), lastOutcome: 'success' },
        }]);
        let savedBuilds: BuildRecord[] = [];
        const sharedSession = { sessionId: 'session-123', builds: savedBuilds } as unknown as SessionRecord;
        patch(sessionBuildRepository, 'findSession', async () => sharedSession);
        patch(sessionBuildRepository, 'updateBuildsIfFound', async (
            _id: string, mutate: (builds: BuildRecord[]) => void
        ) => {
            mutate(savedBuilds);
            return sharedSession;
        });

        const saved = await createOrUpdateBuild({
            sessionId: 'session-123',
            components: [{ type: 'CPU', modelName: 'Offer CPU' }],
            aiGenerated: false,
        });

        const snapshotEntry = (saved.builds[0].snapshots as any[])[0].components[0];
        assert.deepEqual(snapshotEntry.price, { amountBani: 229999, currency: 'RON' });
        assert.equal('_id' in snapshotEntry.price, false);
        assert.deepEqual(
            savedBuildSnapshotsSchema.validate(saved.builds[0].snapshots).error,
            undefined,
            'the produced snapshot must satisfy the persistence contract'
        );

        const ownReport = await getSavedBuildWithCurrentPrices('session-123', saved.builds[0].buildId);
        assert.ok(ownReport.snapshot);
        assert.deepEqual(ownReport.snapshot!.components[0].current.price, { amountBani: 229999, currency: 'RON' });
        assert.equal('_id' in (ownReport.snapshot!.components[0].current.price as object), false);
    });
});
