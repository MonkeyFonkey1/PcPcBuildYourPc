import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    canonicalCategory,
    isKnownCategory,
    validateSpecs,
} from '../src/domain/catalog/categorySpecs';

describe('canonicalCategory', () => {
    it('maps historical category names without changing their meaning', () => {
        assert.equal(canonicalCategory('PC Case'), 'Case');
        assert.equal(canonicalCategory('Power Supply'), 'PSU');
        assert.equal(canonicalCategory('PSU'), 'PSU');
        assert.equal(canonicalCategory('SSD'), 'Storage');
        assert.equal(canonicalCategory('HDD'), 'Storage');
    });

    it('keeps already-canonical and legacy-live names unchanged', () => {
        assert.equal(canonicalCategory('Storage'), 'Storage');
        assert.equal(canonicalCategory('Case'), 'Case');
        assert.equal(canonicalCategory('CPU'), 'CPU');
        assert.equal(canonicalCategory('CPU Cooler'), 'CPU Cooler');
        assert.equal(canonicalCategory('Case Fan'), 'Case Fan');
    });

    it('reports unrecognized categories instead of guessing', () => {
        assert.equal(canonicalCategory('ToFu'), null);
        assert.equal(isKnownCategory('ToFu'), false);
        assert.equal(isKnownCategory('PC Case'), true);
    });
});

describe('validateSpecs', () => {
    it('accepts valid category-specific values with explicit units', () => {
        const cpu = validateSpecs('CPU', {
            socket: 'AM5',
            cores: 8,
            threads: 16,
            boostClockMhz: 5050,
            tdpWatts: 120,
        });
        assert.equal(cpu.ok, true);

        const ram = validateSpecs('RAM', {
            memoryType: 'DDR5',
            capacityGb: 32,
            moduleCount: 2,
            transferRateMtS: 6000,
        });
        assert.equal(ram.ok, true);

        const storage = validateSpecs('Storage', {
            interface: 'NVMe PCIe 4.0 x4',
            formFactor: 'M.2 2280',
            capacityGb: 1000,
        });
        assert.equal(storage.ok, true);
    });

    it('keeps missing information unknown instead of demanding fabricated values', () => {
        const result = validateSpecs('GPU', {});
        assert.equal(result.ok, true);
        assert.equal(validateSpecs('GPU', undefined).ok, true);
    });

    it('accepts fractional RAM heights from manufacturer datasheets', () => {
        assert.equal(validateSpecs('RAM', { heightMm: 31.25 }).ok, true);
        assert.equal(validateSpecs('RAM', { heightMm: 0 }).ok, false);
    });

    it('preserves unknown extra keys for future compatibility inputs', () => {
        const result = validateSpecs('CPU', { socket: 'AM5', someFutureField: 'x' });
        assert.equal(result.ok, true);
    });

    it('rejects wrong types and impossible values', () => {
        assert.equal(validateSpecs('RAM', { capacityGb: 'thirty-two' }).ok, false);
        assert.equal(validateSpecs('RAM', { moduleCount: 0 }).ok, false);
        assert.equal(validateSpecs('PSU', { wattage: -100 }).ok, false);
        assert.equal(validateSpecs('Motherboard', { formFactor: 'XL' }).ok, false);
        assert.equal(validateSpecs('CPU', { integratedGpu: 'yes' }).ok, false);
        assert.equal(validateSpecs('Case', 'ATX').ok, false);
    });

    it('rejects coercible strings instead of validating values that will not be stored', () => {
        assert.equal(validateSpecs('RAM', { capacityGb: '16', moduleCount: '2' }).ok, false);
        assert.equal(validateSpecs('CPU', { integratedGpu: 'false' }).ok, false);
        assert.equal(validateSpecs('RAM', { capacityGb: 16, moduleCount: 2 }).ok, true);
    });
});
