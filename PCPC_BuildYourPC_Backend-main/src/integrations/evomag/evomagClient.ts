import { getConfig } from '../../config/env';

// Bounded evoMAG page fetcher. Fetching is restricted to the configured
// source hosts (safe redirects only — redirects are followed but every
// landed host is re-checked), with a timeout, a response-size limit and an
// identified user agent. There is no proxy, CAPTCHA bypass or cookie
// scraping; persistent blocks stop the caller via the 'blocked' outcome.

export type EvomagFetchOutcome =
    | { status: 'ok'; html: string; finalUrl: string }
    | { status: 'not_found'; url: string }
    | { status: 'blocked'; url: string; httpStatus?: number; detail?: string; retryAfterSeconds?: number }
    | { status: 'rate_limited'; url: string; retryAfterSeconds?: number }
    | { status: 'error'; url: string; detail: string };

const USER_AGENT = 'PCPC-Catalogue-Import/0.1 (local application; contact: owner)';

function isAllowedHost(url: URL, allowedHosts: string[]): boolean {
    return allowedHosts.includes(url.hostname.toLowerCase());
}

function readBoundedBody(response: Response, maxBytes: number): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = response.body?.getReader();
        if (!reader) {
            resolve('');
            return;
        }
        const decoder = new TextDecoder('utf-8', { fatal: false });
        let bytes = 0;
        let text = '';
        const read = (): void => {
            reader.read().then(chunk => {
                if (chunk.done) {
                    resolve(text + decoder.decode());
                    return;
                }
                bytes += chunk.value.byteLength;
                if (bytes > maxBytes) {
                    void reader.cancel();
                    reject(new Error(`response exceeds the ${maxBytes}-byte limit`));
                    return;
                }
                text += decoder.decode(chunk.value, { stream: true });
                void read();
            }).catch(reject);
        };
        void read();
    });
}

export async function fetchEvomagPage(rawUrl: string): Promise<EvomagFetchOutcome> {
    const config = getConfig();

    let url: URL;
    try {
        url = new URL(rawUrl);
    } catch {
        return { status: 'error', url: rawUrl, detail: 'manifest URL is not a valid absolute URL' };
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        return { status: 'error', url: rawUrl, detail: 'only http(s) URLs are fetched' };
    }
    if (!isAllowedHost(url, config.evomagAllowedHosts)) {
        return { status: 'error', url: rawUrl, detail: `host ${url.hostname} is not in the configured source allowlist` };
    }

    // Redirects are followed manually: every hop's Location is checked
    // against the allowlist BEFORE the next request is made, so a redirect
    // chain can never silently fetch a disallowed host.
    const MAX_REDIRECTS = 3;
    let currentUrl = url;
    let response: Response;
    for (let hop = 0; ; hop += 1) {
        try {
            response = await fetch(currentUrl.toString(), {
                headers: { 'User-Agent': USER_AGENT, 'Accept': 'text/html' },
                signal: AbortSignal.timeout(config.evomagTimeoutMs),
                redirect: 'manual',
            });
        } catch (error) {
            const detail = error instanceof Error ? error.message : String(error);
            return { status: 'error', url: rawUrl, detail: `transport failure: ${detail}` };
        }

        if (response.status >= 300 && response.status < 400) {
            const location = response.headers.get('location');
            if (hop >= MAX_REDIRECTS) {
                return { status: 'error', url: rawUrl, detail: `more than ${MAX_REDIRECTS} redirects` };
            }
            if (!location) {
                return { status: 'error', url: rawUrl, detail: `redirect ${response.status} without a Location header` };
            }
            let nextUrl: URL;
            try {
                nextUrl = new URL(location, currentUrl);
            } catch {
                return { status: 'error', url: rawUrl, detail: `redirect Location is not a valid URL: ${location}` };
            }
            if (!isAllowedHost(nextUrl, config.evomagAllowedHosts)) {
                return { status: 'error', url: rawUrl, detail: `redirect to non-allowlisted host ${nextUrl.hostname} was refused` };
            }
            currentUrl = nextUrl;
            continue;
        }
        break;
    }

    const finalHost = currentUrl.hostname.toLowerCase();
    if (!config.evomagAllowedHosts.some(h => h.toLowerCase() === finalHost)) {
        return { status: 'error', url: rawUrl, detail: `redirect landed on non-allowlisted host ${finalHost}` };
    }

    if (response.status === 404 || response.status === 410) {
        return { status: 'not_found', url: rawUrl };
    }
    if (response.status === 429) {
        const retryAfter = Number(response.headers.get('retry-after'));
        return {
            status: 'rate_limited',
            url: rawUrl,
            retryAfterSeconds: Number.isFinite(retryAfter) ? retryAfter : undefined,
        };
    }
    if (response.status === 403 || response.status === 503) {
        return { status: 'blocked', url: rawUrl, httpStatus: response.status };
    }
    if (!response.ok) {
        return { status: 'error', url: rawUrl, detail: `unexpected HTTP ${response.status}` };
    }

    const captchaMarker = /captcha|are you a human|access denied/i.test(
        (response.headers.get('content-type') ?? '') + (response.headers.get('server') ?? '')
    );
    if (captchaMarker) {
        return { status: 'blocked', url: rawUrl, detail: 'block marker in response headers' };
    }

    try {
        const html = await readBoundedBody(response, config.evomagMaxResponseBytes);
        return { status: 'ok', html, finalUrl: currentUrl.toString() };
    } catch (error) {
        return { status: 'error', url: rawUrl, detail: error instanceof Error ? error.message : String(error) };
    }
}
