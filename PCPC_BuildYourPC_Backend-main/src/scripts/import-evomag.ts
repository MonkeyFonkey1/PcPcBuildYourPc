import { readFileSync } from 'fs';
import { canonicalCategory, Category } from '../domain/catalog/categorySpecs';
import { CandidateInput } from '../domain/catalog/importCandidate';
import { fetchEvomagPage } from '../integrations/evomag/evomagClient';
import { parseEvomagPage } from '../integrations/evomag/evomagParser';
import { getConfig } from '../config/env';
import { runImportCommand } from './importCliSupport';

// evoMAG import CLI over an explicit operator-provided manifest — never a
// catalogue-wide crawl. Manifest format (see examples/evomag-manifest.json):
//   [{ "category": "GPU", "brand": "ASUS", "url": "https://www.evomag.ro/..." }]
//   npm run import:evomag -- examples/evomag-manifest.json [--stage|--publish]
// The page is fetched live, parsed and staged as a candidate; a failed or
// blocked fetch is reported per URL and never invents offer facts.

interface ManifestEntry {
    category: string;
    brand: string;
    url: string;
}

async function main(): Promise<void> {
    const fileArg = process.argv[2];
    if (!fileArg) {
        console.error('Usage: npm run import:evomag -- <manifest.json> [--stage|--publish]');
        process.exitCode = 1;
        return;
    }
    const mode = process.argv.includes('--publish')
        ? 'publish' as const
        : process.argv.includes('--stage') ? 'stage' as const : 'preview' as const;

    const config = getConfig();
    let entries: ManifestEntry[];
    try {
        entries = JSON.parse(readFileSync(fileArg, 'utf8')) as ManifestEntry[];
    } catch (error) {
        console.error(`Manifest could not be read: ${error instanceof Error ? error.message : String(error)}`);
        process.exitCode = 1;
        return;
    }

    const candidates: CandidateInput[] = [];
    for (const [index, entry] of entries.entries()) {
        const category = canonicalCategory(entry.category);
        if (!category) {
            console.log(`  SKIP entry ${index + 1}: unknown category "${entry.category}"`);
            continue;
        }

        const outcome = await fetchEvomagPage(entry.url);
        if (outcome.status !== 'ok') {
            console.log(`  FETCH ${entry.url}: ${outcome.status}${'detail' in outcome ? ` (${outcome.detail})` : ''}`);
            continue;
        }

        const parsed = parseEvomagPage(outcome.html);
        if (parsed.status !== 'parsed') {
            console.log(`  PARSE ${entry.url}: ${parsed.issue ?? 'page could not be parsed'}`);
            continue;
        }

        // Only RON prices may enter the offer model; a page selling in another
        // currency is reported, never converted.
        if ((parsed.currency ?? '').toUpperCase() !== 'RON') {
            console.log(`  SKIP ${entry.url}: currency ${parsed.currency} is not RON — no offer staged`);
            continue;
        }

        // The retailer product id is derived from the product URL path; the
        // parsed MPN is the identity evidence, the title the display name.
        const urlPath = entry.url.split('?')[0].replace(/\/+$/, '');
        const retailerProductId = urlPath.split('/').pop() ?? urlPath;

        candidates.push({
            sourceType: 'evomag',
            sourceProductId: parsed.mpn ?? retailerProductId,
            sourceUrl: entry.url,
            collectedAt: new Date(),
            component: {
                type: category as Category,
                brand: entry.brand,
                modelName: parsed.title ?? parsed.mpn ?? retailerProductId,
                mpn: parsed.mpn,
                specs: {},
            },
            offer: parsed.priceRon
                ? {
                    retailer: 'evomag',
                    retailerProductId,
                    url: entry.url,
                    price: parsed.priceRon, // converted by the central parser at validation
                    currency: 'RON',
                    availability: parsed.availability,
                } as CandidateInput['offer']
                : undefined,
            sourceEvidence: { priceCrossCheck: parsed.priceCrossCheck },
        });

        // Conservative pacing between retailer requests.
        await new Promise(resolve => setTimeout(resolve, config.evomagRequestDelayMs));
    }

    await runImportCommand(candidates, mode);
}

void main();
