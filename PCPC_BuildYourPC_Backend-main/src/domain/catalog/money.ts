// Money handling for the new data model: integer bani plus explicit currency.
//
// Rules (documented in docs/chapters/04-data-model.md):
// - Amounts are stored as integer bani inside JavaScript's safe-integer range.
// - Parsing accepts at most two decimal places; more precise input is invalid
//   and must be resolved by the caller. `roundToBani` implements the single
//   sanctioned rounding rule (half away from zero) for import boundaries that
//   legitimately receive more precise values.
// - String input is parsed digit-by-digit; floating-point multiplication is
//   never used to derive bani, so 829.99 becomes 82999 exactly.

export type Currency = 'RON';

export const MAX_BANI = Number.MAX_SAFE_INTEGER;
export const MIN_BANI = -Number.MAX_SAFE_INTEGER;

export class MoneyError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'MoneyError';
    }
}

function assertSafeBani(bani: number): void {
    if (!Number.isInteger(bani)) {
        throw new MoneyError('Amount must be an integer number of bani');
    }
    if (bani < MIN_BANI || bani > MAX_BANI) {
        throw new MoneyError('Amount exceeds the safe-integer range');
    }
}

// Parses exact decimal text (or an integer) into bani. Rejects negative,
// non-finite, malformed and more-than-two-decimal values without rounding.
export function parseAmountToBani(input: string | number): number {
    const raw = typeof input === 'number' ? String(input) : input.trim();
    if (raw === '') throw new MoneyError('Amount is empty');

    const match = /^(\d+)(?:\.(\d+))?$/.exec(raw);
    if (!match) {
        throw new MoneyError('Amount is not a non-negative decimal number');
    }

    const [, integerPart, fractionPart = ''] = match;
    if (fractionPart.length > 2) {
        throw new MoneyError('Amount has more than two decimal places');
    }

    const fractionalDigits = (fractionPart + '00').slice(0, 2);
    const bani = BigInt(integerPart) * 100n + BigInt(fractionalDigits);

    if (bani > BigInt(MAX_BANI)) {
        throw new MoneyError('Amount exceeds the safe-integer range');
    }
    return Number(bani);
}

// Single sanctioned rounding rule for sources with extra precision: half up,
// applied on the decimal text before bani conversion. Negative amounts remain
// invalid for prices, so rounding never produces them either.
export function roundToBani(input: string | number): number {
    const raw = typeof input === 'number' ? String(input) : input.trim();
    const match = /^(\d+)(?:\.(\d+))?$/.exec(raw);
    if (!match) throw new MoneyError('Amount is not a non-negative decimal number');

    const [, integerPart, fractionPart = ''] = match;
    const kept = fractionPart.slice(0, 2).padEnd(2, '0');
    const rest = fractionPart.slice(2);

    let bani = BigInt(integerPart) * 100n + BigInt(kept || '0');
    if (rest.length > 0 && rest[0] >= '5') bani += 1n;

    if (bani > BigInt(MAX_BANI)) {
        throw new MoneyError('Amount exceeds the safe-integer range');
    }
    return Number(bani);
}

// Exact integer display conversion: bani → "829.99". No floats.
export function formatBani(amountBani: number): string {
    assertSafeBani(amountBani);
    const negative = amountBani < 0;
    const abs = BigInt(Math.abs(amountBani));
    const units = abs / 100n;
    const fraction = (abs % 100n).toString().padStart(2, '0');
    return `${negative ? '-' : ''}${units}.${fraction}`;
}

// Sums bani amounts with the safe-integer guard; used for parts totals.
export function sumBani(amounts: number[]): number {
    return amounts.reduce((total, amount) => {
        assertSafeBani(amount);
        const next = total + amount;
        assertSafeBani(next);
        return next;
    }, 0);
}

export interface LegacyPrice {
    // Historical amounts predate the money model: currency is unknown and may
    // be dollars or euros. They must never be relabelled as RON.
    amount: number;
    currency: 'unknown';
}
