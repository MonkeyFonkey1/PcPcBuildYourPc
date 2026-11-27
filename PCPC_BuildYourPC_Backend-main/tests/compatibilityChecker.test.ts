import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CompatibilityChecker } from '../src/domain/compatibility/CompatibilityChecker';

describe('CompatibilityChecker filters', () => {
    it('rejects CPUs with an incompatible socket', () => {
        const motherboard = { type: 'Motherboard', socket: 'AM5', specs: {} };
        const cpu = { type: 'CPU', socket: 'LGA1700', specs: {} };
        const checker = new CompatibilityChecker([]);

        const result = checker.getCompatibleCPUs(motherboard as any, [cpu as any]);

        assert.deepEqual(result, []);
    });

    it('does not treat two missing sockets as compatible', () => {
        const motherboard = { type: 'Motherboard', specs: {} };
        const cpu = { type: 'CPU', specs: {} };
        const checker = new CompatibilityChecker([]);

        const result = checker.getCompatibleCPUs(motherboard as any, [cpu as any]);

        assert.deepEqual(result, []);
    });

    it('accepts the same socket regardless of casing and storage location', () => {
        const motherboard = { type: 'Motherboard', socket: 'AM5', specs: {} };
        const cpu = { type: 'CPU', specs: { socket: 'am5' } };
        const checker = new CompatibilityChecker([]);

        const result = checker.getCompatibleCPUs(motherboard as any, [cpu as any]);

        assert.equal(result.length, 1);
    });

    it('matches RAM memory types case-insensitively', () => {
        const motherboard = { type: 'Motherboard', specs: { memoryType: 'DDR5' } };
        const compatibleRam = { type: 'RAM', specs: { memoryType: 'ddr5' } };
        const incompatibleRam = { type: 'RAM', specs: { memoryType: 'DDR4' } };
        const checker = new CompatibilityChecker([]);

        const result = checker.getCompatibleRAM(
            motherboard as any,
            [compatibleRam, incompatibleRam] as any
        );

        assert.deepEqual(result, [compatibleRam]);
    });
});
