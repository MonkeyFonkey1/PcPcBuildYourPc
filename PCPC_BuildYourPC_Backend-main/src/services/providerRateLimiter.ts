// Fixed-window in-memory rate limiter for provider calls (Chapter 9 prompt 3).
//
// The AI intake API forwards user text to an external provider, so the route
// boundary caps how often one caller can trigger those calls. The limiter is
// deliberately small: per-key counters in a fixed window, no persistence, no
// distribution claims. It protects the provider from hammering, not from
// abuse across server restarts.

export interface RateLimitDecision {
    allowed: boolean;
    retryAfterSeconds?: number;
}

export interface FixedWindowRateLimiter {
    check(key: string): RateLimitDecision;
}

export interface RateLimiterOptions {
    windowMs: number;
    maxRequests: number;
    now?: () => number;
}

export function createFixedWindowRateLimiter(options: RateLimiterOptions): FixedWindowRateLimiter {
    const now = options.now ?? (() => Date.now());
    const windows = new Map<string, { windowStart: number; count: number }>();

    function check(key: string): RateLimitDecision {
        const current = now();
        const entry = windows.get(key);
        if (!entry || current - entry.windowStart >= options.windowMs) {
            windows.set(key, { windowStart: current, count: 1 });
            return { allowed: true };
        }
        entry.count += 1;
        if (entry.count <= options.maxRequests) {
            return { allowed: true };
        }
        return {
            allowed: false,
            retryAfterSeconds: Math.max(1, Math.ceil((entry.windowStart + options.windowMs - current) / 1000)),
        };
    }

    return { check };
}
