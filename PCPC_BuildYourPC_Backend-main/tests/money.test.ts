import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    MoneyError,
    formatBani,
    parseAmountToBani,
    roundToBani,
    sumBani,
} from '../src/domain/catalog/money';

describe('parseAmountToBani', () => {
    it('converts exact decimal input without floating-point error', () => {
        assert.equal(parseAmountToBani('829.99'), 82999);
        assert.equal(parseAmountToBani(829.99), 82999); // number stringifies to the same digits
        assert.equal(parseAmountToBani('0.1'), 10);
        assert.equal(parseAmountToBani('1450'), 145000);
        assert.equal(parseAmountToBani('0.05'), 5);
    });

    it('accepts whole and one-decimal values', () => {
        assert.equal(parseAmountToBani('10.5'), 1050);
        assert.equal(parseAmountToBani('10'), 1000);
    });

    it('rejects negative, malformed, empty and non-finite input', () => {
        assert.throws(() => parseAmountToBani('-1'), MoneyError);
        assert.throws(() => parseAmountToBani('abc'), MoneyError);
        assert.throws(() => parseAmountToBani(''), MoneyError);
        assert.throws(() => parseAmountToBani('1,234'), MoneyError);
        assert.throws(() => parseAmountToBani(Number.NaN), MoneyError);
        assert.throws(() => parseAmountToBani(Number.POSITIVE_INFINITY), MoneyError);
    });

    it('rejects values more precise than two decimals instead of rounding silently', () => {
        assert.throws(() => parseAmountToBani('829.999'), MoneyError);
        assert.throws(() => parseAmountToBani('0.001'), MoneyError);
    });

    it('rejects amounts outside the safe-integer range', () => {
        assert.throws(() => parseAmountToBani('99999999999999999999'), MoneyError);
    });
});

describe('roundToBani', () => {
    it('rounds half up for over-precise import values', () => {
        assert.equal(roundToBani('829.985'), 82999); // .985 → .99
        assert.equal(roundToBani('829.9849'), 82998);
        assert.equal(roundToBani('0.005'), 1);
        assert.equal(roundToBani(10.129), 1013);
    });

    it('rejects malformed input', () => {
        assert.throws(() => roundToBani('abc'), MoneyError);
    });
});

describe('formatBani', () => {
    it('converts bani to exact display text without float division error', () => {
        assert.equal(formatBani(82999), '829.99');
        assert.equal(formatBani(1000), '10.00');
        assert.equal(formatBani(5), '0.05');
        assert.equal(formatBani(-5), '-0.05');
        assert.throws(() => formatBani(1.5), MoneyError);
    });
});

describe('sumBani', () => {
    it('sums parts totals exactly', () => {
        assert.equal(sumBani([82999, 210000, 500]), 293499);
        assert.equal(sumBani([]), 0);
    });

    it('rejects results outside the safe-integer range', () => {
        assert.throws(() => sumBani([Number.MAX_SAFE_INTEGER - 100, 1000]), MoneyError);
        assert.throws(() => sumBani([1.5]), MoneyError);
    });
});
