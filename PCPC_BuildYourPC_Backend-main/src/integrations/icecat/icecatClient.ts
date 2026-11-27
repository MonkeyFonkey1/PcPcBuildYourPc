import { getConfig } from '../../config/env';

// Open Icecat client. Fetches one product by brand + exact MPN using the
// documented live API. Credentials (the owner's own free account) are read
// from configuration and stay server-side; they are optional — without them
// the endpoint serves the open/free content and marks the response
// `DemoAccount: true`, which the mapper records in provenance so demo-sourced
// facts remain identifiable. No demo credential is hardcoded here.
//
// Outcome classification distinguishes free content, restricted (Full Icecat)
// content, missing products, authentication failures, rate limits, malformed
// responses and transport errors.

export type IcecatOutcome =
    | { status: 'ok'; generalInfo: Record<string, unknown>; features: { name?: string; value?: string; rawValue?: string; presentationValue?: string }[]; demoAccount: boolean; url: string }
    | { status: 'restricted'; httpStatus: number; url: string; detail?: string }
    | { status: 'missing'; httpStatus?: number; url: string; detail?: string }
    | { status: 'auth_failed'; httpStatus: number; url: string }
    | { status: 'rate_limited'; httpStatus: number; url: string; retryAfterSeconds?: number }
    | { status: 'malformed'; url: string; detail: string }
    | { status: 'error'; url: string; detail: string };

const REQUEST_TIMEOUT_MS = 20000;

export function buildIcecatUrl(baseUrl: string, brand: string, mpn: string): string {
    const url = new URL(baseUrl);
    url.searchParams.set('lang', 'EN');
    url.searchParams.set('shopname', 'openicecat-live');
    url.searchParams.set('Brand', brand);
    url.searchParams.set('ProductCode', mpn);
    return url.toString();
}

function classifyHttpError(status: number, body: string, url: string): IcecatOutcome {
    const detail = (() => {
        try {
            const parsed = JSON.parse(body);
            return parsed?.Message ?? body.slice(0, 200);
        } catch {
            return body.slice(0, 200);
        }
    })();

    if (status === 401 || status === 403) {
        // The documented Free-vs-Full boundary responds 403 with an app_key
        // message; restricted content must not be treated as missing.
        if (/app_key|Full Icecat/i.test(detail ?? '')) {
            return { status: 'restricted', httpStatus: status, url, detail };
        }
        if (status === 401) return { status: 'auth_failed', httpStatus: status, url };
        return { status: 'restricted', httpStatus: status, url, detail };
    }
    if (status === 404) return { status: 'missing', httpStatus: status, url };
    if (status === 429) {
        return { status: 'rate_limited', httpStatus: status, url };
    }
    if (status >= 500) return { status: 'error', url, detail: `upstream ${status}` };
    return { status: 'error', url, detail: `unexpected HTTP ${status}` };
}

export async function fetchIcecatProduct(brand: string, mpn: string): Promise<IcecatOutcome> {
    const config = getConfig();
    const url = buildIcecatUrl(config.icecatBaseUrl, brand, mpn);

    const headers: Record<string, string> = {
        'User-Agent': 'PCPC-Catalogue-Import/0.1 (local application)',
        'Accept': 'application/json',
    };
    if (config.icecatUsername && config.icecatPassword) {
        const credentials = Buffer.from(`${config.icecatUsername}:${config.icecatPassword}`).toString('base64');
        headers['Authorization'] = `Basic ${credentials}`;
    }

    let response: Response;
    try {
        response = await fetch(url, {
            headers,
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            redirect: 'follow',
        });
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        return { status: 'error', url, detail: `transport failure: ${detail}` };
    }

    if (!response.ok) {
        const body = await response.text().catch(() => '');
        return classifyHttpError(response.status, body, url);
    }

    let payload: unknown;
    try {
        payload = await response.json();
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        return { status: 'malformed', url, detail: `response is not valid JSON: ${detail}` };
    }
    if (payload === null || typeof payload !== 'object') {
        return { status: 'malformed', url, detail: 'response JSON is not an object' };
    }

    const data = (payload as { data?: unknown }).data;
    if (data !== undefined && (data === null || typeof data !== 'object' || Array.isArray(data))) {
        return { status: 'malformed', url, detail: 'response "data" is not a product object' };
    }

    const groups = (data as { FeaturesGroups?: unknown } | undefined)?.FeaturesGroups;
    if (groups !== undefined && groups !== null && !Array.isArray(groups)) {
        return { status: 'malformed', url, detail: 'response "FeaturesGroups" is not a list' };
    }

    const generalInfo = (data as { GeneralInfo?: unknown } | undefined)?.GeneralInfo;
    if (!generalInfo || typeof generalInfo !== 'object' || Array.isArray(generalInfo)) {
        return { status: 'missing', httpStatus: response.status, url, detail: 'no product data in response' };
    }
    const productInfo = generalInfo as Record<string, unknown>;

    const features = ((groups as unknown[]) ?? []).flatMap(group => {
        const typed = (group ?? {}) as {
            Features?: { Feature?: { Name?: { Value?: string } }; RawValue?: string; PresentationValue?: string }[];
        };
        return (typed.Features ?? []).map(feature => ({
            name: feature.Feature?.Name?.Value,
            value: feature.RawValue,
            rawValue: feature.RawValue,
            presentationValue: feature.PresentationValue,
        }));
    });

    return {
        status: 'ok',
        generalInfo: productInfo,
        features,
        demoAccount: Boolean((data as { DemoAccount?: boolean } | undefined)?.DemoAccount),
        url,
    };
}
