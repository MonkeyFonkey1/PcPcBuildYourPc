// Pure evoMAG product-page parser. Extracts the structured offer facts the
// page exposes as HTML microdata (mirroring the data-feasibility experiment):
// itemprops for mpn/price/priceCurrency/availability plus the H1 title, and
// cross-checks the structured price against the visible `data-price` offer
// markup so an old price, an installment figure or a different product's
// number cannot pass unnoticed.
//
// The parser never decides availability semantics beyond mapping the
// schema.org value; unsupported values become 'unknown'.

export interface EvomagParsedPage {
    status: 'parsed' | 'incomplete';
    title?: string;
    mpn?: string;
    priceRon?: string;          // decimal text exactly as structured on the page
    currency?: string;
    availability: 'in_stock' | 'out_of_stock' | 'unknown';
    priceCrossCheck: 'matches_offer_markup' | 'mismatch' | 'no_offer_markup' | 'no_price';
    issue?: string;
}

function unique(values: string[]): string | undefined {
    const distinct = [...new Set(values.map(v => v.trim()).filter(v => v !== ''))];
    return distinct.length === 1 ? distinct[0] : undefined;
}

function extractItemprops(html: string, prop: string): string[] {
    const values: string[] = [];
    const pattern = new RegExp(`itemprop=["']${prop}["'][^>]*?(?:content|href|data)=["']([^"']*)["']`, 'gi');
    // Also the reversed attribute order (content before itemprop).
    const reversed = new RegExp(`(?:content|href|data)=["']([^"']*)["'][^>]*?itemprop=["']${prop}["']`, 'gi');
    for (const patternInstance of [pattern, reversed]) {
        for (const match of html.matchAll(patternInstance)) {
            values.push(match[1]);
        }
    }
    return values;
}

function extractTitle(html: string): string | undefined {
    const match = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
    if (!match) return undefined;
    const text = match[1]
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    return text || undefined;
}

export function parseEvomagPage(html: string): EvomagParsedPage {
    const title = extractTitle(html);
    const mpn = unique(extractItemprops(html, 'mpn'));
    const price = unique(extractItemprops(html, 'price'));
    const currency = unique(extractItemprops(html, 'priceCurrency'));
    const availabilityRaw = unique(extractItemprops(html, 'availability'));

    const availability = (() => {
        const value = (availabilityRaw ?? '').toLowerCase();
        if (value.endsWith('/instock')) return 'in_stock' as const;
        if (value.endsWith('/outofstock')) return 'out_of_stock' as const;
        return 'unknown' as const;
    })();

    if (price === undefined || currency === undefined) {
        return {
            status: 'incomplete',
            title,
            mpn,
            availability,
            priceCrossCheck: 'no_price',
            issue: price === undefined ? 'no structured price found on the page' : 'no structured currency found on the page',
        };
    }

    if (!/^\d+(?:\.\d{1,2})?$/.test(price) || price === '0' || price === '0.00') {
        return {
            status: 'incomplete',
            title, mpn, currency, availability,
            priceCrossCheck: 'no_price',
            issue: `structured price is not a usable positive decimal ("${price}")`,
        };
    }

    const markupPrices = [...html.matchAll(/data-price=["']([0-9.]+)["']/g)].map(m => m[1]);
    if (markupPrices.length === 0) {
        return {
            status: 'incomplete',
            title, mpn, priceRon: price, currency, availability,
            priceCrossCheck: 'no_offer_markup',
            issue: 'no data-price offer markup found to cross-check against',
        };
    }

    if (!markupPrices.includes(price)) {
        return {
            status: 'incomplete',
            title, mpn, priceRon: price, currency, availability,
            priceCrossCheck: 'mismatch',
            issue: `structured price ${price} does not appear in offer markup [${markupPrices.slice(0, 5).join(', ')}] — possible old price, installments or unrelated product`,
        };
    }

    return {
        status: 'parsed',
        title, mpn, priceRon: price, currency, availability,
        priceCrossCheck: 'matches_offer_markup',
    };
}
