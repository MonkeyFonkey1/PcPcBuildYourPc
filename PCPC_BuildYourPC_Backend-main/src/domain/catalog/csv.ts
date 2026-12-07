import { canonicalCategory, Category } from './categorySpecs';
import { CandidateInput } from './importCandidate';

// CSV fallback import. A small correct RFC 4180 parser: quoted fields,
// embedded commas/newlines/escaped quotes, CR/LF/CRLF record separators and
// UTF-8 BOM. No dependency needed for this scope; behaviour is covered by
// focused tests. Input is expected to be decoded UTF-8 text (the BOM is
// stripped here so the first header is not corrupted).

export interface CsvRowError {
    row: number;      // 1-based data row number (excluding the header)
    field?: string;
    message: string;
}

export interface CsvParseResult {
    headers: string[];
    records: string[][];
}

export function parseCsv(text: string): CsvParseResult {
    const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

    const records: string[][] = [];
    let field = '';
    let record: string[] = [];
    let inQuotes = false;

    const endField = () => {
        record.push(field);
        field = '';
    };
    const endRecord = () => {
        endField();
        records.push(record);
        record = [];
    };

    for (let i = 0; i < clean.length; i += 1) {
        const char = clean[i];
        if (inQuotes) {
            if (char === '"') {
                if (clean[i + 1] === '"') {
                    field += '"';
                    i += 1;
                } else {
                    inQuotes = false;
                }
            } else {
                field += char;
            }
            continue;
        }
        if (char === '"') {
            inQuotes = true;
        } else if (char === ',') {
            endField();
        } else if (char === '\n') {
            endRecord();
        } else if (char === '\r') {
            if (clean[i + 1] === '\n') i += 1;
            endRecord();
        } else {
            field += char;
        }
    }
    // Final record without a trailing newline; skip a wholly empty last line.
    if (field !== '' || record.length > 0) {
        endRecord();
    }

    const nonEmpty = records.filter(rec => !(rec.length === 1 && rec[0].trim() === ''));
    const [headers, ...data] = nonEmpty;
    return { headers: headers.map(h => h.trim()), records: data };
}

export interface CsvImportResult {
    candidates: CandidateInput[];
    rowErrors: CsvRowError[];
}

// Required columns; extra columns are ignored.
const REQUIRED_COLUMNS = ['type', 'brand', 'modelName', 'mpn', 'gtin', 'specs', 'retailer', 'retailerProductId', 'url', 'priceRon', 'availability', 'sourceUrl', 'notes'];

function parseSpecsField(raw: string): { specs?: Record<string, unknown>; error?: string } {
    if (!raw.trim()) return { specs: {} };
    try {
        const parsed = JSON.parse(raw);
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
            return { error: 'specs must be a JSON object' };
        }
        return { specs: parsed as Record<string, unknown> };
    } catch {
        return { error: 'specs is not valid JSON' };
    }
}

// Parses UTF-8 CSV text with the documented header into candidate inputs.
// Rows fail independently; valid rows still produce candidates.
export function parseComponentCsv(text: string, options: { sourceType: 'csv' | 'manufacturer' }): CsvImportResult {
    const { headers, records } = parseCsv(text);
    const missing = REQUIRED_COLUMNS.filter(column => !headers.includes(column));
    if (missing.length > 0) {
        throw new Error(`CSV header is missing required columns: ${missing.join(', ')}`);
    }

    const columnIndex = new Map(headers.map((header, index) => [header, index]));
    const cell = (record: string[], column: string): string => {
        const index = columnIndex.get(column);
        return index === undefined ? '' : (record[index] ?? '').trim();
    };

    const candidates: CandidateInput[] = [];
    const rowErrors: CsvRowError[] = [];

    records.forEach((record, rowIndex) => {
        const rowNumber = rowIndex + 1;
        if (record.length === 1 && record[0].trim() === '') return; // blank line

        const typeValue = cell(record, 'type');
        const category: Category | null = canonicalCategory(typeValue);
        if (!category) {
            rowErrors.push({ row: rowNumber, field: 'type', message: `unknown component type "${typeValue}"` });
            return;
        }

        const { specs, error } = parseSpecsField(cell(record, 'specs'));
        if (error) {
            rowErrors.push({ row: rowNumber, field: 'specs', message: error });
            return;
        }

        const gtin = cell(record, 'gtin')
            .split(';')
            .map(value => value.trim())
            .filter(Boolean);

        const priceText = cell(record, 'priceRon');
        const notes = cell(record, 'notes');

        candidates.push({
            sourceType: options.sourceType,
            sourceProductId: cell(record, 'mpn') || `${category}:${cell(record, 'brand')}:${cell(record, 'modelName')}`,
            sourceUrl: cell(record, 'sourceUrl') || undefined,
            notes: notes || undefined,
            sourceEvidence: notes ? { notes } : undefined,
            component: {
                type: category,
                brand: cell(record, 'brand'),
                modelName: cell(record, 'modelName'),
                mpn: cell(record, 'mpn') || undefined,
                gtin: gtin.length > 0 ? gtin : undefined,
                specs: specs ?? {},
            },
            offer: cell(record, 'retailer')
                ? {
                    retailer: cell(record, 'retailer'),
                    retailerProductId: cell(record, 'retailerProductId'),
                    url: cell(record, 'url'),
                    // Price converted through the central parser at validation.
                    priceBani: undefined as never,
                    price: priceText || undefined,
                    currency: 'RON',
                    availability: ((): 'in_stock' | 'out_of_stock' | 'unknown' => {
                        const value = cell(record, 'availability').toLowerCase();
                        if (value === 'in_stock') return 'in_stock';
                        if (value === 'out_of_stock') return 'out_of_stock';
                        return 'unknown';
                    })(),
                } as CandidateInput['offer']
                : undefined,
        });
    });

    return { candidates, rowErrors };
}

export const CSV_HEADER_EXAMPLE = REQUIRED_COLUMNS.join(',');
