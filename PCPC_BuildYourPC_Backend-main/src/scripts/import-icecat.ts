import { readFileSync } from 'fs';
import { canonicalCategory } from '../domain/catalog/categorySpecs';
import { mapIcecatProduct, icecatCategoryMismatch } from '../domain/catalog/icecatMapping';
import { fetchIcecatProduct } from '../integrations/icecat/icecatClient';
import { CandidateInput } from '../domain/catalog/importCandidate';
import { runImportCommand } from './importCliSupport';

// Open Icecat specification import CLI over an operator-provided manifest.
// Manifest format (see examples/icecat-manifest.json):
//   [{ "category": "CPU", "brand": "AMD", "mpn": "100-100000923" }]
//   npm run import:icecat -- examples/icecat-manifest.json [--stage|--publish]
// Credentials (the owner's own free Icecat account) are read from
// ICECAT_USERNAME/ICECAT_PASSWORD when set; without them free content is
// fetched under demo access and the response is marked as demo-sourced.

interface ManifestEntry {
    category: string;
    brand: string;
    mpn: string;
}

async function main(): Promise<void> {
    const fileArg = process.argv[2];
    if (!fileArg) {
        console.error('Usage: npm run import:icecat -- <manifest.json> [--stage|--publish]');
        process.exitCode = 1;
        return;
    }
    const mode = process.argv.includes('--publish')
        ? 'publish' as const
        : process.argv.includes('--stage') ? 'stage' as const : 'preview' as const;

    let entries: ManifestEntry[];
    try {
        entries = JSON.parse(readFileSync(fileArg, 'utf8')) as ManifestEntry[];
    } catch (error) {
        console.error(`Manifest could not be read: ${error instanceof Error ? error.message : String(error)}`);
        process.exitCode = 1;
        return;
    }

    const candidates: CandidateInput[] = [];
    for (const entry of entries) {
        const category = canonicalCategory(entry.category);
        if (!category) {
            console.log(`  SKIP ${entry.mpn}: unknown category "${entry.category}"`);
            continue;
        }

        const outcome = await fetchIcecatProduct(entry.brand, entry.mpn);
        if (outcome.status !== 'ok') {
            console.log(`  FETCH ${entry.brand} ${entry.mpn}: ${outcome.status}${'detail' in outcome ? ` (${outcome.detail})` : ''}`);
            continue;
        }

        const mismatch = icecatCategoryMismatch(outcome.generalInfo, category);
        if (mismatch) {
            console.log(`  MAP ${entry.brand} ${entry.mpn}: ${mismatch} (staged with the requested category ${category})`);
        }

        const mapped = mapIcecatProduct(outcome.generalInfo, outcome.features, category);
        candidates.push({
            sourceType: 'icecat',
            sourceProductId: mapped.mpn ?? entry.mpn,
            sourceUrl: outcome.url,
            collectedAt: new Date(),
            component: {
                type: category,
                brand: mapped.brand,
                modelName: mapped.modelName,
                mpn: mapped.mpn,
                gtin: mapped.gtin,
                specs: mapped.specs,
            },
            sourceEvidence: {
                demoAccount: outcome.demoAccount,
                unmappedFeatureCount: mapped.unmappedFeatureCount,
            },
        });
    }

    await runImportCommand(candidates, mode);
}

void main();
