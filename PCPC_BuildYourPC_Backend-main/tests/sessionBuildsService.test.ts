import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import type { Request, Response } from 'express';
import * as sessionBuildsController from '../src/controllers/sessionBuildsController';
import { BuildRecord, SessionRecord } from '../src/repositories/sessionBuildRepository';
import * as componentRepository from '../src/repositories/componentRepository';
import * as sessionBuildRepository from '../src/repositories/sessionBuildRepository';
import { NotFoundError, ValidationError } from '../src/errors/applicationErrors';
import {
    createOrUpdateBuild,
    deleteBuildById,
    getBuildById,
    replaceComponentInBuild,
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

const patchedNamespaces = [componentRepository, sessionBuildRepository];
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
                totalPrice: 300,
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
        patch(componentRepository, 'findByExactModelNames', async () => []);
        let mutatorApplied = false;
        let savedBuilds: BuildRecord[] = [];
        patch(sessionBuildRepository as any, 'upsertAndSaveBuilds', async (
            sessionId: string,
            mutate: (builds: BuildRecord[]) => void | Promise<void>
        ) => {
            const builds: BuildRecord[] = [];
            mutate(builds);
            mutatorApplied = true;
            savedBuilds = builds;
            return { sessionId, builds } as unknown as SessionRecord;
        });

        const session = await createOrUpdateBuild({
            sessionId: 'session-123',
            buildId: 'build-9',
            components: [{ type: 'CPU', modelName: 'Test CPU', price: 300 }],
            totalPrice: 300,
            aiGenerated: false,
        });

        assert.equal(mutatorApplied, true);
        assert.equal(session.sessionId, 'session-123');
        assert.equal(savedBuilds.length, 1);
        assert.equal(savedBuilds[0].buildId, 'build-9');
        assert.equal(savedBuilds[0].components.length, 1);
        assert.equal(savedBuilds[0].aiGenerated, false);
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
    it('reports missing database components in the not-found payload', async () => {
        patch(sessionBuildRepository as any, 'findSession', async () => makeSession());
        patch(componentRepository as any, 'findByModelNames', async () => []);

        await assert.rejects(
            () => validateSessionBuild('session-123'),
            (error: any) => {
                assert.ok(error instanceof NotFoundError);
                assert.equal(error.statusCode, 404);
                assert.equal(error.message, 'Some components are missing from the database.');
                assert.deepEqual(
                    (error.payload as { missingComponents: string[] } | undefined)
                        ?.missingComponents?.sort(),
                    ['test cpu', 'test gpu']
                );
                return true;
            }
        );
    });

    it('returns compatibility issues when every component is present', async () => {
        patch(sessionBuildRepository as any, 'findSession', async () => makeSession());
        patch(componentRepository as any, 'findByModelNames', async () => [
            { type: 'CPU', modelName: 'Test CPU', price: 300, specs: {} },
            { type: 'GPU', modelName: 'Test GPU', price: 700, specs: {} },
        ]);

        const result = await validateSessionBuild('session-123');
        assert.ok(Array.isArray(result.issues));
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
        patch(componentRepository as any, 'findByExactModelNames', async () => []);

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
        await validateComponentStepByStep('session-123', 'RAM', 'New RAM');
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

        const result = await validateComponentStepByStep(session.sessionId, 'CPU', incompatible.modelName);
        assert.match(result.issues[0], /Intel CPU/);
    });

    it('validates builds independently within the same session', async () => {
        const intelBoard = { ...board, modelName: 'Intel Board', specs: { socket: 'LGA1700' } };
        const session = makeSession();
        session.builds[0].components = [board, installed];
        session.builds.push({ ...session.builds[0], buildId: 'build-2', components: [intelBoard, incompatible] });
        patch(sessionBuildRepository, 'findSession', async () => session);
        patch(componentRepository, 'findByModelNames', async () => [board, incompatible, intelBoard, installed]);

        const result = await validateSessionBuild(session.sessionId);
        assert.deepEqual(result.issues, []);
        assert.equal(result.warnings.length, 2);
    });

    it('exposes an unknown BIOS warning in the manual validation response', async () => {
        const session = makeSession();
        session.builds[0].components = [board, installed];
        patch(sessionBuildRepository, 'findSession', async () => session);
        patch(componentRepository, 'findByModelNames', async () => [board, installed]);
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
            { body: { sessionId: session.sessionId } } as Request,
            response as unknown as Response,
        );

        assert.equal(status, 200);
        assert.match(body?.message ?? '', /unverified/);
        assert.match(body?.warnings[0] ?? '', /installed BIOS support/);
    });

    it('rejects an incompatible direct save and lets a BIOS warning through', async () => {
        let saves = 0;
        patch(componentRepository, 'findByExactModelNames', async () => [board, installed, incompatible]);
        patch(sessionBuildRepository, 'upsertAndSaveBuilds', async (_id: string, mutate: (builds: BuildRecord[]) => void) => {
            saves += 1;
            const session = makeSession({ builds: [] });
            mutate(session.builds);
            return session;
        });
        const input = {
            sessionId: 'session-123', buildId: 'build-1', totalPrice: 800, aiGenerated: false,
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
