import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    buildCompatibilityCacheKey,
    getComponentSocket,
} from '../src/domain/compatibility/componentAccessors';

describe('component compatibility helpers', () => {
    it('reads and normalizes sockets from either supported location', () => {
        assert.equal(getComponentSocket({ socket: ' AM5 ' }), 'am5');
        assert.equal(getComponentSocket({ specs: { socket: 'LGA1700' } }), 'lga1700');
    });

    it('includes normalized socket and form factor in the cache key', () => {
        const atxKey = buildCompatibilityCacheKey('Case', {
            socket: ' AM5 ',
            specs: { memoryType: 'DDR5', formFactor: 'ATX' },
        });
        const microAtxKey = buildCompatibilityCacheKey('Case', {
            socket: 'am5',
            specs: { memoryType: 'ddr5', formFactor: 'Micro-ATX' },
        });

        assert.equal(atxKey.motherboardSocket, 'am5');
        assert.equal(atxKey.formFactor, 'atx');
        assert.notDeepEqual(atxKey, microAtxKey);
    });
});
