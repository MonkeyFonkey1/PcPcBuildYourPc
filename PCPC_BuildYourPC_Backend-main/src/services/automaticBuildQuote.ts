import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { BadRequestError } from '../errors/applicationErrors';
import type { SaveSelectedCandidateInput } from './sessionBuildsService';

const key = randomBytes(32);
const quoteLifetimeMs = 30 * 60 * 1000;

export interface AutomaticBuildQuote extends SaveSelectedCandidateInput {
    expiresAt: number;
}

function signature(payload: string): Buffer {
    return createHmac('sha256', key).update(payload).digest();
}

export function issueAutomaticBuildQuote(input: SaveSelectedCandidateInput): string {
    const quote: AutomaticBuildQuote = { ...input, expiresAt: Date.now() + quoteLifetimeMs };
    const payload = Buffer.from(JSON.stringify(quote)).toString('base64url');
    return `${payload}.${signature(payload).toString('base64url')}`;
}

export function readAutomaticBuildQuote(value: string): AutomaticBuildQuote {
    const [payload, encoded, ...extra] = value.split('.');
    const supplied = Buffer.from(encoded ?? '', 'base64url');
    const expected = signature(payload);
    if (extra.length > 0 || !payload || supplied.length !== expected.length
        || !timingSafeEqual(supplied, expected)) {
        throw new BadRequestError('Invalid build quote. Search for builds again.');
    }

    const quote: AutomaticBuildQuote = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (quote.expiresAt <= Date.now()) {
        throw new BadRequestError('This build quote has expired. Search for builds again.');
    }
    return quote;
}
