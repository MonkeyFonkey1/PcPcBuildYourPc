import { readFileSync } from 'fs';
import { parseComponentCsv } from '../domain/catalog/csv';
import { runImportCommand } from './importCliSupport';

// CSV import CLI.
//   npm run import:csv -- examples/catalogue.csv            # preview
//   npm run import:csv -- examples/catalogue.csv --stage    # stage for review
//   npm run import:csv -- examples/catalogue.csv --publish  # stage + publish exact matches
// Row-level problems are reported with their row number; valid rows still stage.

async function main(): Promise<void> {
    const fileArg = process.argv[2];
    if (!fileArg) {
        console.error('Usage: npm run import:csv -- <file.csv> [--stage|--publish]');
        process.exitCode = 1;
        return;
    }
    const mode = process.argv.includes('--publish')
        ? 'publish' as const
        : process.argv.includes('--stage') ? 'stage' as const : 'preview' as const;

    let candidates;
    try {
        const text = readFileSync(fileArg, 'utf8');
        const result = parseComponentCsv(text, { sourceType: 'csv' });
        candidates = result.candidates;
        for (const rowError of result.rowErrors) {
            console.log(`  ROW ${rowError.row}${rowError.field ? ` (${rowError.field})` : ''}: ${rowError.message}`);
        }
    } catch (error) {
        console.error(`CSV could not be read: ${error instanceof Error ? error.message : String(error)}`);
        process.exitCode = 1;
        return;
    }

    await runImportCommand(candidates, mode);
}

void main();
