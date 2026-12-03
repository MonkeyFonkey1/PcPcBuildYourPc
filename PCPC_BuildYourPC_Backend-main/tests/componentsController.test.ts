import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import * as sessionBuildRepository from '../src/repositories/sessionBuildRepository';
import {
    deleteComponent,
    searchComponents,
    searchComponentsWithoutCompatibilty,
} from '../src/controllers/componentsController';

// HTTP-layer tests: the controller reads request input, delegates to the
// service and translates outcomes into responses. Repositories are patched so
// no MongoDB instance is required.

const savedFindSession = (sessionBuildRepository as any).findSession;

afterEach(() => {
    (sessionBuildRepository as any).findSession = savedFindSession;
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
    it('sends exactly one 404 response when the requested draft does not exist', async () => {
        (sessionBuildRepository as any).findSession = async () => ({
            sessionId: 'session-123',
            builds: [],
        });
        const { response, statusCodes, responseBodies } = createResponseRecorder();

        await searchComponents(
            { query: { type: 'CPU', sessionId: 'session-123', buildId: 'missing-build' } } as any,
            response as any
        );

        assert.deepEqual(statusCodes, [404]);
        assert.equal(responseBodies.length, 1);
        assert.deepEqual(responseBodies[0], { message: 'Build not found' });
    });

    it('rejects requests missing type, sessionId or buildId', async () => {
        const { response, statusCodes, responseBodies } = createResponseRecorder();

        await searchComponents({ query: { type: 'CPU' } } as any, response as any);

        assert.deepEqual(statusCodes, [400]);
        assert.deepEqual(responseBodies[0], {
            message: 'Missing required query parameters: type, sessionId or buildId',
        });
    });
});

describe('searchComponentsWithoutCompatibilty', () => {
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
});

describe('deleteComponent', () => {
    it('rejects an invalid ObjectId before deleting a component', async () => {
        const { response, statusCodes, responseBodies } = createResponseRecorder();

        await deleteComponent(
            { params: { id: 'invalid-id' } } as any,
            response as any
        );

        assert.deepEqual(statusCodes, [400]);
        assert.deepEqual(responseBodies[0], { message: 'Invalid ObjectId format' });
    });
});
