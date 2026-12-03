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

    it('includes motherboard limits and preserves the number of installed parts in the cache key', () => {
        const board = {
            type: 'Motherboard', modelName: 'Board', price: 500,
            specs: { memoryType: 'DDR5', formFactor: 'ATX', memorySlots: 2, maxMemoryGb: 32 },
        };
        const ram = { type: 'RAM', modelName: 'Kit', price: 100, specs: { capacityGb: 16 } };
        const key = buildCompatibilityCacheKey('RAM', [board, ram]);
        const higherLimits = { ...board, specs: { ...board.specs, memorySlots: 4, maxMemoryGb: 64 } };

        assert.notDeepEqual(key, buildCompatibilityCacheKey('RAM', [higherLimits, ram]));
        assert.notDeepEqual(key, buildCompatibilityCacheKey('RAM', [board, ram, ram]));
    });
});
