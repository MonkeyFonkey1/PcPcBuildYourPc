import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import * as cachedQueryRepository from '../src/repositories/cachedQueryRepository';
import * as componentRepository from '../src/repositories/componentRepository';
import * as sessionBuildRepository from '../src/repositories/sessionBuildRepository';
import { NotFoundError } from '../src/errors/applicationErrors';
import {
    addComponent,
    deleteComponent,
    getComponentById,
    getCompatibleMotherboards,
    searchCompatibleComponents,
    searchComponentsWithoutCompatibility,
    updateComponent,
} from '../src/services/componentsService';

const motherboard = {
    type: 'Motherboard',
    modelName: 'Test Board',
    price: 500,
    specs: { socket: 'AM5', formFactor: 'ATX', memoryType: 'DDR5' },
};

const savedExports = new WeakMap<Record<string, unknown>, Record<string, unknown>>();
function patch(moduleNamespace: Record<string, unknown>, name: string, value: unknown): void {
    let saved = savedExports.get(moduleNamespace);
    if (!saved) {
        saved = {};
        savedExports.set(moduleNamespace, saved);
    }
    if (!(name in saved)) {
        saved[name] = moduleNamespace[name];
    }
    (moduleNamespace as any)[name] = value;
}

const patchedNamespaces = [componentRepository, cachedQueryRepository, sessionBuildRepository];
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

describe('searchCompatibleComponents', () => {
    it('requires a buildId to scope the search to a draft', async () => {
        patch(sessionBuildRepository as any, 'findSession', async () => ({
            sessionId: 'session-123',
            builds: [],
        }));

        await assert.rejects(
            () => searchCompatibleComponents('RAM', 'session-123', ''),
            (error: any) => {
                assert.equal(error.statusCode, 400);
                assert.match(error.message, /buildId is required/);
                return true;
            }
        );
    });

    it('throws not-found when the session does not exist', async () => {
        patch(sessionBuildRepository as any, 'findSession', async () => null);

        await assert.rejects(
            () => searchCompatibleComponents('RAM', 'missing-session', 'build-1'),
            (error: any) => {
                assert.ok(error instanceof NotFoundError);
                assert.equal(error.statusCode, 404);
                assert.equal(error.message, 'Session not found');
                return true;
            }
        );
    });

    it('throws not-found when the requested draft does not exist', async () => {
        patch(sessionBuildRepository as any, 'findSession', async () => ({
            sessionId: 'session-123',
            builds: [],
        }));

        await assert.rejects(
            () => searchCompatibleComponents('RAM', 'session-123', 'missing-build'),
            (error: any) => {
                assert.equal(error.statusCode, 404);
                assert.equal(error.message, 'Build not found');
                return true;
            }
        );
    });

    it('returns cached results without querying components on a cache hit', async () => {
        patch(sessionBuildRepository as any, 'findSession', async () => ({
            sessionId: 'session-123',
            builds: [{
                buildId: 'build-1',
                components: [{
                    type: 'Motherboard',
                    modelName: 'Test Board',
                    price: 500,
                    specs: motherboard.specs,
                }],
                totalPrice: 500,
                createdAt: new Date(),
                expiresAt: new Date(),
                aiGenerated: false,
            }],
        }));

        const cachedResults = [{ type: 'RAM', modelName: 'Cached RAM', price: 200, specs: {} }];
        let findFreshCalls = 0;
        patch(cachedQueryRepository as any, 'findFresh', async () => {
            findFreshCalls += 1;
            return cachedResults;
        });

        let findByQueryCalled = false;
        patch(componentRepository as any, 'findByQuery', async () => {
            findByQueryCalled = true;
            return [];
        });

        const result = await searchCompatibleComponents('RAM', 'session-123', 'build-1');

        assert.equal(findFreshCalls, 1);
        assert.equal(findByQueryCalled, false);
        assert.deepEqual(result, cachedResults);
    });

    it('filters, caches and returns compatible components on a cache miss', async () => {
        patch(sessionBuildRepository as any, 'findSession', async () => ({
            sessionId: 'session-123',
            builds: [{
                buildId: 'build-1',
                components: [{
                    type: 'Motherboard',
                    modelName: 'Test Board',
                    price: 500,
                    specs: motherboard.specs,
                }],
                totalPrice: 500,
                createdAt: new Date(),
                expiresAt: new Date(),
                aiGenerated: false,
            }],
        }));

        patch(cachedQueryRepository as any, 'findFresh', async () => null);

        patch(componentRepository as any, 'findByQuery', async (query: unknown) => {
            assert.deepEqual(query, { type: 'RAM' });
            return [
                { type: 'RAM', modelName: 'Compatible RAM', price: 200, specs: { memoryType: 'DDR5' } },
                { type: 'RAM', modelName: 'Incompatible RAM', price: 200, specs: { memoryType: 'DDR4' } },
            ];
        });

        let cacheCreate: { queryType: string; queryParams: unknown } | null = null;
        patch(cachedQueryRepository as any, 'create', async (
            queryType: string,
            queryParams: unknown
        ) => {
            cacheCreate = { queryType, queryParams };
        });

        const result = await searchCompatibleComponents('RAM', 'session-123', 'build-1');

        assert.deepEqual(result.map(c => c.modelName), ['Compatible RAM']);
        assert.ok(cacheCreate);
        assert.equal((cacheCreate as any).queryType, 'compatibility_search');
        assert.ok((cacheCreate as any).queryParams);
    });
    it('filters PSU candidates with the CPU and GPU from the requested draft', async () => {
        patch(sessionBuildRepository, 'findSession', async () => ({
            sessionId: 'session-123',
            builds: [{ buildId: 'build-1', components: [
                { type: 'CPU', modelName: 'CPU', price: 100, specs: { tdpWatts: 125 } },
                { type: 'GPU', modelName: 'GPU', price: 200, specs: { tdpWatts: 300 } },
            ] }],
        }));
        patch(cachedQueryRepository, 'findFresh', async () => null);
        patch(cachedQueryRepository, 'create', async () => undefined);
        const adequate = { type: 'PSU', modelName: '650 W', price: 100, specs: { wattage: 650 } };
        patch(componentRepository, 'findByQuery', async () => [
            adequate,
            { ...adequate, modelName: '450 W', specs: { wattage: 450 } },
        ]);

        assert.deepEqual(await searchCompatibleComponents('PSU', 'session-123', 'build-1'), [adequate]);
    });

    it('filters the motherboard endpoint through the engine, including RAM slots', async () => {
        patch(sessionBuildRepository, 'findSession', async () => ({
            sessionId: 'session-123',
            builds: [{ buildId: 'build-1', components: [
                { type: 'RAM', modelName: 'Kit', price: 100, specs: { memoryType: 'DDR5', moduleCount: 4 } },
            ] }],
        }));
        patch(cachedQueryRepository, 'findFresh', async () => null);
        patch(cachedQueryRepository, 'create', async () => undefined);
        const fits = { ...motherboard, specs: { ...motherboard.specs, memorySlots: 4 } };
        patch(componentRepository, 'findByQuery', async () => [
            fits,
            { ...motherboard, modelName: 'Two slots', specs: { ...motherboard.specs, memorySlots: 2 } },
        ]);

        assert.deepEqual(await getCompatibleMotherboards('session-123', 'build-1'), [fits]);
    });

    it('does not return results cached for a different draft state', async () => {
        const draftA = {
            buildId: 'build-1',
            components: [{
                type: 'Motherboard',
                modelName: 'Four Slots Board',
                price: 500,
                specs: { socket: 'AM5', formFactor: 'ATX', memoryType: 'DDR5', memorySlots: 4 },
            }],
        };
        const draftB = {
            buildId: 'build-2',
            components: [{
                type: 'Motherboard',
                modelName: 'Two Slots Board',
                price: 500,
                specs: { socket: 'AM5', formFactor: 'ATX', memoryType: 'DDR5', memorySlots: 2 },
            }],
        };
        patch(sessionBuildRepository, 'findSession', async () => ({
            sessionId: 'session-123',
            builds: [draftA, draftB],
        }));
        patch(cachedQueryRepository, 'findFresh', async () => null);
        patch(cachedQueryRepository, 'create', async () => undefined);
        patch(componentRepository, 'findByQuery', async () => []);

        const seenKeys: unknown[] = [];
        patch(cachedQueryRepository, 'findFresh', async (_type: string, key: unknown) => {
            seenKeys.push(key);
            return null;
        });

        await searchCompatibleComponents('RAM', 'session-123', 'build-1');
        await searchCompatibleComponents('RAM', 'session-123', 'build-2');

        assert.equal(seenKeys.length, 2);
        assert.notDeepEqual(seenKeys[0], seenKeys[1]);
    });

});

describe('getComponentById', () => {
    it('rejects an invalid ObjectId before querying MongoDB', async () => {
        let findByIdCalled = false;
        patch(componentRepository as any, 'findById', async () => {
            findByIdCalled = true;
            return null;
        });

        await assert.rejects(
            () => getComponentById('invalid-id'),
            (error: any) => {
                assert.equal(error.statusCode, 400);
                assert.equal(error.message, 'Invalid ObjectId format');
                return true;
            }
        );
        assert.equal(findByIdCalled, false);
    });

    it('throws not-found when the component does not exist', async () => {
        patch(componentRepository as any, 'isValidComponentId', () => true);
        patch(componentRepository as any, 'findById', async () => null);

        await assert.rejects(
            () => getComponentById('507f1f77bcf86cd799439011'),
            (error: any) => {
                assert.equal(error.statusCode, 404);
                assert.equal(error.message, 'Component not found');
                return true;
            }
        );
    });
});

describe('searchComponentsWithoutCompatibility', () => {
    it('builds the structured query, caches and returns results on a cache miss', async () => {
        patch(cachedQueryRepository as any, 'findFresh', async () => null);

        patch(componentRepository as any, 'findByQuery', async (query: unknown) => {
            assert.deepEqual(query, {
                type: 'GPU',
                price: { $gte: 100, $lte: 2000 },
            });
            return [{ type: 'GPU', modelName: 'Test GPU', price: 1500, specs: {} }];
        });

        let cacheCreate: { queryType: string; queryParams: unknown } | null = null;
        patch(cachedQueryRepository as any, 'create', async (
            queryType: string,
            queryParams: unknown
        ) => {
            cacheCreate = { queryType, queryParams };
        });

        const result = await searchComponentsWithoutCompatibility({
            type: 'GPU',
            minPrice: 100,
            maxPrice: 2000,
        });

        assert.equal(result.length, 1);
        assert.ok(cacheCreate);
        assert.equal((cacheCreate as any).queryType, 'component_search');
        assert.deepEqual((cacheCreate as any).queryParams, {
            type: 'GPU',
            price: { $gte: 100, $lte: 2000 },
        });
    });

    it('returns cached results without querying components on a cache hit', async () => {
        const cachedResults = [{ type: 'GPU', modelName: 'Cached GPU', price: 1500, specs: {} }];
        patch(cachedQueryRepository as any, 'findFresh', async () => cachedResults);

        let findByQueryCalled = false;
        patch(componentRepository as any, 'findByQuery', async () => {
            findByQueryCalled = true;
            return [];
        });

        const result = await searchComponentsWithoutCompatibility({ type: 'GPU' });

        assert.deepEqual(result, cachedResults);
        assert.equal(findByQueryCalled, false);
    });
});

describe('component mutations', () => {
    it('creates a component with the manual unverified default stamp and invalidates caches', async () => {
        const created = { type: 'CPU', modelName: 'New CPU', price: 100, specs: { socket: 'AM5' } };
        let receivedProvenance: unknown;
        patch(componentRepository as any, 'create', async (data: any) => {
            receivedProvenance = data.provenance;
            return created;
        });

        const invalidations: unknown[] = [];
        patch(cachedQueryRepository as any, 'invalidateByTypes', async (types: unknown) => {
            invalidations.push(types);
        });

        const result = await addComponent(created);

        assert.deepEqual(receivedProvenance, {
            sourceType: 'manual',
            reviewStatus: 'unverified',
            corrections: [],
        });
        assert.deepEqual(result, created);
        assert.deepEqual(invalidations, [['component_search', 'compatibility_search']]);
    });

    it('keeps explicit caller-supplied provenance instead of the manual default', async () => {
        const created = { type: 'CPU', modelName: 'New CPU', price: 100, specs: { socket: 'AM5' } };
        let receivedProvenance: unknown;
        patch(componentRepository as any, 'create', async (data: any) => {
            receivedProvenance = data.provenance;
            return created;
        });
        patch(cachedQueryRepository as any, 'invalidateByTypes', async () => undefined);

        await addComponent({
            ...created,
            provenance: { sourceType: 'icecat', reviewStatus: 'reviewed', corrections: [] },
        });

        assert.deepEqual(receivedProvenance, {
            sourceType: 'icecat',
            reviewStatus: 'reviewed',
            corrections: [],
        });
    });

    it('rejects updates with an invalid ObjectId before touching MongoDB', async () => {
        let updateByIdCalled = false;
        patch(componentRepository as any, 'updateById', async () => {
            updateByIdCalled = true;
            return null;
        });

        await assert.rejects(
            () => updateComponent('invalid-id', { price: 1 }),
            (error: any) => {
                assert.equal(error.statusCode, 400);
                assert.equal(error.message, 'Invalid ObjectId format');
                return true;
            }
        );
        assert.equal(updateByIdCalled, false);
    });

    it('rejects deleting a missing component with not-found', async () => {
        patch(componentRepository as any, 'isValidComponentId', () => true);
        patch(componentRepository as any, 'deleteById', async () => null);

        let invalidateCalled = false;
        patch(cachedQueryRepository as any, 'invalidateByTypes', async () => {
            invalidateCalled = true;
        });

        await assert.rejects(
            () => deleteComponent('507f1f77bcf86cd799439011'),
            (error: any) => {
                assert.equal(error.statusCode, 404);
                assert.equal(error.message, 'Component not found');
                return true;
            }
        );
        assert.equal(invalidateCalled, false);
    });
});
