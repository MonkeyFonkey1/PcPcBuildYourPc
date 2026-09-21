import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import CachedQuery from '../src/models/cachedQuery';
import Component from '../src/models/component';
import SessionBuild from '../src/models/sessionBuild';
import {
    addComponent,
    deleteComponent,
    searchComponents,
    searchComponentsWithoutCompatibilty,
} from '../src/controllers/componentsController';

const originalFindOne = SessionBuild.findOne;
const originalDeleteMany = CachedQuery.deleteMany;
const originalComponentSave = Component.prototype.save;

afterEach(() => {
    (SessionBuild as any).findOne = originalFindOne;
    (CachedQuery as any).deleteMany = originalDeleteMany;
    Component.prototype.save = originalComponentSave;
});

function createResponseRecorder() {
    const statusCodes: number[] = [];
    const responseBodies: unknown[] = [];
    const response = {
        status(code: number) {
            statusCodes.push(code);
            return this;
        },
        json(body: unknown) {
            responseBodies.push(body);
            return this;
        },
    };

    return { response, statusCodes, responseBodies };
}

describe('searchComponents', () => {
    it('sends exactly one 404 response when the session has no builds', async () => {
        (SessionBuild as any).findOne = async () => ({ builds: [] });
        const { response, statusCodes, responseBodies } = createResponseRecorder();

        await searchComponents(
            { query: { type: 'CPU', sessionId: 'session-123' } } as any,
            response as any
        );

        assert.deepEqual(statusCodes, [404]);
        assert.equal(responseBodies.length, 1);
        assert.deepEqual(responseBodies[0], { message: 'No build found in session' });
    });

    it('rejects invalid numeric filters before querying MongoDB', async () => {
        const { response, statusCodes, responseBodies } = createResponseRecorder();

        await searchComponentsWithoutCompatibilty(
            { query: { minPrice: 'not-a-number' } } as any,
            response as any
        );

        assert.deepEqual(statusCodes, [400]);
        assert.deepEqual(responseBodies[0], {
            message: 'wattage, minPrice and maxPrice must be non-negative numbers',
        });
    });

    it('rejects an invalid ObjectId before deleting a component', async () => {
        const { response, statusCodes, responseBodies } = createResponseRecorder();

        await deleteComponent(
            { params: { id: 'invalid-id' } } as any,
            response as any
        );

        assert.deepEqual(statusCodes, [400]);
        assert.deepEqual(responseBodies[0], { message: 'Invalid ObjectId format' });
    });

    it('invalidates component search caches after creating a component', async () => {
        let invalidationQuery: unknown;
        Component.prototype.save = async function (this: any) {
            return this;
        } as any;
        (CachedQuery as any).deleteMany = async (query: unknown) => {
            invalidationQuery = query;
            return { deletedCount: 2 };
        };
        const { response, statusCodes } = createResponseRecorder();

        await addComponent(
            {
                body: {
                    type: 'CPU',
                    brand: 'AMD',
                    modelName: 'Test CPU',
                    price: 100,
                    specs: { socket: 'AM5' },
                },
            } as any,
            response as any
        );

        assert.deepEqual(statusCodes, [201]);
        assert.deepEqual(invalidationQuery, {
            query_type: {
                $in: ['component_search', 'compatibility_search'],
            },
        });
    });
});
