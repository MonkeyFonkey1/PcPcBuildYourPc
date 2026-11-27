import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseComponentCsv, CSV_HEADER_EXAMPLE } from '../src/domain/catalog/csv';
import { normalizedCandidate } from '../src/domain/catalog/importCandidate';

const HEADER = CSV_HEADER_EXAMPLE;

describe('parseComponentCsv', () => {
    it('parses quoted rows with embedded commas and UTF-8', () => {
        const csv = '\uFEFF' + HEADER + '\n' +
            'CPU,AMD,"Ryzen 5 7600, 6-core",100-100000923,,"{""coreCount"":6}",,,,,,,note\n';
        const result = parseComponentCsv(csv, { sourceType: 'csv' });
        assert.deepEqual(result.rowErrors, []);
        assert.equal(result.candidates.length, 1);
        assert.equal(result.candidates[0].component?.modelName, 'Ryzen 5 7600, 6-core');
    });

    it('reports row-specific errors and keeps valid rows', () => {
        const csv = HEADER + '\n' +
            'BrokenMachine,AMD,Ryzen 5 7600,100-100000923,,{},,,,,,,\n' +
            'GPU,ASUS,Dual RTX 4060,DUAL-RTX4060-O8G,,{},,,,,,,\n';
        const result = parseComponentCsv(csv, { sourceType: 'csv' });
        assert.equal(result.candidates.length, 1);
        assert.equal(result.rowErrors.length, 1);
        assert.equal(result.rowErrors[0].row, 1);
        assert.match(result.rowErrors[0].message, /unknown component type/);
    });

    it('splits semicolon-separated GTIN values', () => {
        const csv = HEADER + '\n' +
            'RAM,Corsair,Vengeance LPX 16GB,CMK16GX4M2E3200C16,8890202214603;08890202214610,{},,,,,,,\n';
        const result = parseComponentCsv(csv, { sourceType: 'csv' });
        assert.deepEqual(result.candidates[0].component?.gtin, ['8890202214603', '08890202214610']);
    });

    it('marks malformed specs JSON as a row error', () => {
        const csv = HEADER + '\nPSU,Corsair,CX650,CP-9020220-EU,,"{not json}",,,,,,,\n';
        const result = parseComponentCsv(csv, { sourceType: 'csv' });
        assert.equal(result.candidates.length, 0);
        assert.match(result.rowErrors[0].message, /specs/);
    });

    it('omits the offer when no retailer column is present', () => {
        const csv = HEADER + '\nPSU,Corsair,CX650,CP-9020220-EU,,{},,,,,,,\n';
        const result = parseComponentCsv(csv, { sourceType: 'csv' });
        assert.equal(result.candidates[0].offer, undefined);
    });
});

describe('candidate validation covers category specifications', () => {
    it('rejects a negative RAM capacity at staging, not at publication', () => {
        const csv = HEADER + '\n' +
            'RAM,Corsair,Bad kit,CMK-NEG,,"{""capacityGb"":-16}",,,,,,,\n';
        const result = parseComponentCsv(csv, { sourceType: 'csv' });
        const candidate = normalizedCandidate(result.candidates[0]);
        assert.equal(candidate.validation.ok, false);
        assert.ok(candidate.validation.issues.some(issue => issue.includes('capacityGb')));
    });

    it('rejects a RAM capacity that is not a whole number', () => {
        const csv = HEADER + '\n' +
            'RAM,Corsair,Bad kit,CMK-FRAC,,"{""capacityGb"":16.5}",,,,,,,\n';
        const result = parseComponentCsv(csv, { sourceType: 'csv' });
        const candidate = normalizedCandidate(result.candidates[0]);
        assert.equal(candidate.validation.ok, false);
    });

    it('accepts a valid specification set', () => {
        const csv = HEADER + '\n' +
            'RAM,Corsair,Vengeance,CMK16,,"{""capacityGb"":16,""moduleCount"":2,""transferRateMtS"":3200}",,,,,,,\n';
        const result = parseComponentCsv(csv, { sourceType: 'csv' });
        const candidate = normalizedCandidate(result.candidates[0]);
        assert.equal(candidate.validation.ok, true);
        assert.deepEqual(candidate.validation.issues, []);
    });
});

describe('CSV price conversion through the central parser', () => {
    it('converts a decimal RON price to integer bani on validation', () => {
        const csv = HEADER + '\n' +
            'GPU,ASUS,Dual RTX 4060,DUAL-RTX4060-O8G,,{},evomag,p1,https://www.evomag.ro/p1,1349.99,in_stock,,\n';
        const result = parseComponentCsv(csv, { sourceType: 'csv' });
        const candidate = normalizedCandidate(result.candidates[0]);
        assert.equal(candidate.validation.ok, true);
        assert.equal(candidate.offer?.priceBani, 134999);
    });

    it('rejects a price with excessive precision', () => {
        const csv = HEADER + '\n' +
            'GPU,ASUS,Dual RTX 4060,DUAL-RTX4060-O8G,,{},evomag,p1,https://www.evomag.ro/p1,10.999,in_stock,,\n';
        const result = parseComponentCsv(csv, { sourceType: 'csv' });
        const candidate = normalizedCandidate(result.candidates[0]);
        assert.equal(candidate.validation.ok, false);
        assert.ok(candidate.validation.issues.some(issue => issue.includes('decimal')));
    });
});
