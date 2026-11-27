import { Category, canonicalCategory } from './categorySpecs';

// Maps Open Icecat feature data (English feature names + values) into the
// Chapter 4 category specifications. Rules:
//
// - Values are taken from RawValue/PresentationValue; a numeric field is only
//   produced when the source states a number with a recognized unit.
// - Missing/unrecognized features stay unknown — nothing is fabricated, and
//   no power consumption is inferred from recommended-PSU capacity.
// - Included accessories/variants are not inferred from marketing text.
//
// The response shape is the documented live API shape:
// data.GeneralInfo{Brand, ProductName, BrandPartCode, GTIN[], Category{Name{Value}}},
// data.FeaturesGroups[]{Features[]{Feature{Name{Value}}, RawValue, PresentationValue}}.

export interface IcecatFeature {
    name?: string;
    value?: string;
    presentationValue?: string;
}

export interface IcecatGeneralInfo {
    Brand?: string;
    ProductName?: string;
    BrandPartCode?: string;
    GTIN?: string[];
    Category?: { Name?: { Value?: string } };
}

export interface IcecatMappedProduct {
    type: Category | null;            // mapped from the Icecat category, if recognized
    brand: string;
    modelName: string;
    mpn?: string;
    gtin?: string[];
    specs: Record<string, unknown>;
    unmappedFeatureCount: number;
}

interface NumberWithUnit {
    value: number;
    unit: string;
}

function parseNumberWithUnit(presentation: string | undefined, raw: string | undefined): NumberWithUnit | null {
    const presentationNumber = presentation?.match(/(-?\d+(?:[.,]\d+)?)\s*([^\s\d].*)?/);
    if (presentationNumber) {
        const value = Number(presentationNumber[1].replace(',', '.'));
        if (Number.isFinite(value)) {
            return { value, unit: (presentationNumber[2] ?? '').trim() };
        }
    }
    const rawNumber = raw?.match(/^-?\d+(?:\.\d+)?$/);
    if (rawNumber) {
        return { value: Number(rawNumber[0]), unit: '' };
    }
    return null;
}

function toInt(numberWithUnit: NumberWithUnit | null): number | undefined {
    if (!numberWithUnit || !Number.isFinite(numberWithUnit.value)) return undefined;
    return Math.round(numberWithUnit.value);
}

const GHZ = new Set(['GHz']);
const MM = new Set(['mm']);

function numericField(presentation: string | undefined, raw: string | undefined, expectedUnit: Set<string>, scale: (n: NumberWithUnit) => number | undefined = toInt): number | undefined {
    const numberWithUnit = parseNumberWithUnit(presentation, raw);
    if (!numberWithUnit) return undefined;
    if (expectedUnit.size > 0 && numberWithUnit.unit && !expectedUnit.has(numberWithUnit.unit)) return undefined;
    const scaled = scale(numberWithUnit);
    return scaled === undefined || !Number.isFinite(scaled) ? undefined : scaled;
}

function normalizeMemoryType(value: string): string {
    return value.replace(/-SDRAM$/i, '').trim();
}

function normalizeSocket(value: string): string {
    return value.replace(/^Socket\s+/i, '').trim();
}

function yesNo(value: string | undefined): boolean | undefined {
    if (value === undefined) return undefined;
    const normalized = value.trim().toLowerCase();
    if (['y', 'yes', 'true'].includes(normalized)) return true;
    if (['n', 'no', 'false'].includes(normalized)) return false;
    return undefined;
}

type Transform = (feature: IcecatFeature) => unknown;

function stringField(transform?: (value: string) => string): Transform {
    return feature => {
        const value = feature.value ?? feature.presentationValue;
        if (value === undefined || value === '') return undefined;
        return transform ? transform(value) : value;
    };
}

function numberField(unit: Set<string> = new Set(), scale?: (n: NumberWithUnit) => number | undefined): Transform {
    return feature => numericField(feature.presentationValue, feature.value, unit, scale);
}

function identity(): Transform {
    return feature => feature.value ?? feature.presentationValue;
}

// Per-category mapping of Icecat English feature names into the Chapter 4
// category specification fields (categorySpecs.ts) with explicit units.
const FEATURE_MAP: Record<Category, Record<string, Transform>> = {
    'CPU': {
        'Processor socket': stringField(normalizeSocket),
        'Processor cores': numberField(),
        'Processor threads': numberField(),
        'Processor base frequency': numberField(GHZ, n => Math.round(n.value * 1000)),
        'Processor boost frequency': numberField(GHZ, n => Math.round(n.value * 1000)),
        'Thermal Design Power (TDP)': numberField(new Set(['W'])),
        'On-board graphics card': feature => yesNo(feature.value),
    },
    'Motherboard': {
        'Supported processor sockets': stringField(normalizeSocket),
        'Motherboard chipset': identity(),
        'Motherboard form factor': identity(),
        'Supported memory types': stringField(normalizeMemoryType),
        'Number of memory slots': numberField(),
        'Maximum internal memory': numberField(new Set(['GB'])),
        'Number of SATA III connectors': numberField(),
        'Number of M.2 (M) slots': numberField(),
        'PCI Express x16 (Gen 4.x) slots': numberField(),
    },
    'RAM': {
        'Internal memory type': stringField(normalizeMemoryType),
        'Internal memory': numberField(new Set(['GB'])),
        'Memory layout (modules x size)': identity(), // parsed below into moduleCount
        'Memory clock speed': numberField(new Set(['MT/s', 'MHz'])),
    },
    'GPU': {
        'Graphics processor': identity(),
        'Discrete graphics card memory': numberField(new Set(['GB'])),
        'Graphics card memory type': identity(),
        'Length': numberField(new Set(['mm'])),
        'Thermal Design Power (TDP)': numberField(new Set(['W'])),
    },
    'Storage': {
        'SSD capacity': numberField(new Set(['GB'])),
        'HDD capacity': numberField(new Set(['GB'])),
        'SSD form factor': identity(),
        'Interface': identity(),
        'Read speed': numberField(new Set(['MB/s'])),
        'Write speed': numberField(new Set(['MB/s'])),
    },
    'PSU': {
        'Total power': numberField(new Set(['W'])),
        '80 PLUS certification': identity(),
        'ATX Power connector (24-pin)': feature => yesNo(feature.value),
    },
    'Case': {
        'Motherboard form factor': identity(),
        'Supported motherboard form factors': identity(),
        'Maximum graphics card length': numberField(new Set(['mm'])),
        'Max CPU cooler height': numberField(new Set(['mm'])),
    },
    'CPU Cooler': {
        'Supported processor sockets': feature => {
            const value = feature.value ?? feature.presentationValue;
            if (!value) return undefined;
            return value.split(',').map(part => normalizeSocket(part)).filter(Boolean);
        },
        'Height': numberField(new Set(['mm'])),
        'Thermal Design Power (TDP)': numberField(new Set(['W'])),
    },
    'Case Fan': {
        'Fan diameter': numberField(new Set(['mm'])),
    },
};

// Icecat feature name → Chapter 4 spec field name. Features absent here are
// reported as unmapped instead of being stored under foreign key names.
const SPEC_FIELD_NAMES: Record<Category, Record<string, string>> = {
    'CPU': {
        'Processor socket': 'socket',
        'Processor cores': 'cores',
        'Processor threads': 'threads',
        'Processor base frequency': 'baseClockMhz',
        'Processor boost frequency': 'boostClockMhz',
        'Thermal Design Power (TDP)': 'tdpWatts',
        'On-board graphics card': 'integratedGpu',
    },
    'Motherboard': {
        'Supported processor sockets': 'socket',
        'Motherboard chipset': 'chipset',
        'Motherboard form factor': 'formFactor',
        'Supported memory types': 'memoryType',
        'Number of memory slots': 'memorySlots',
        'Maximum internal memory': 'maxMemoryGb',
        'Number of SATA III connectors': 'sataPorts',
        'Number of M.2 (M) slots': 'nvmeSlots',
        'PCI Express x16 (Gen 4.x) slots': 'gpuSlots',
    },
    'RAM': {
        'Internal memory type': 'memoryType',
        'Internal memory': 'capacityGb',
        'Memory clock speed': 'transferRateMtS',
    },
    'GPU': {
        'Graphics processor': 'gpuChipset',
        'Discrete graphics card memory': 'vramGb',
        'Graphics card memory type': 'vramType',
        'Length': 'lengthMm',
        'Thermal Design Power (TDP)': 'tdpWatts',
    },
    'Storage': {
        'SSD capacity': 'capacityGb',
        'HDD capacity': 'capacityGb',
        'SSD form factor': 'formFactor',
        'Interface': 'interface',
        'Read speed': 'readSpeedMbS',
        'Write speed': 'writeSpeedMbS',
    },
    'PSU': {
        'Total power': 'wattage',
        '80 PLUS certification': 'efficiencyCertification',
    },
    'Case': {
        'Motherboard form factor': 'formFactor',
        'Supported motherboard form factors': 'formFactor',
        'Maximum graphics card length': 'maxGpuLengthMm',
        'Max CPU cooler height': 'maxCpuCoolerHeightMm',
    },
    'CPU Cooler': {
        'Supported processor sockets': 'socketSupport',
        'Height': 'coolerHeightMm',
        'Thermal Design Power (TDP)': 'tdpCapacityWatts',
    },
    'Case Fan': {
        'Fan diameter': 'fanSizeMm',
    },
};

const ICECAT_CATEGORY_MAP: Record<string, Category> = {
    'Processors': 'CPU',
    'Motherboards': 'Motherboard',
    'Memory modules': 'RAM',
    'Graphics Cards': 'GPU',
    'SSDs': 'Storage',
    'HDDs': 'Storage',
    'Power Supply Units': 'PSU',
    'PC cases': 'Case',
    'Computer cases': 'Case',
    'CPU Coolers': 'CPU Cooler',
    'Fans': 'Case Fan',
};

function parseModuleCount(layout: string | undefined): number | undefined {
    // "2 x 16 GB" → 2; "1 x 32 GB" → 1
    const match = layout?.match(/(\d+)\s*x\s*\d+/i);
    if (!match) return undefined;
    const count = Number(match[1]);
    return Number.isInteger(count) && count > 0 ? count : undefined;
}

// The component schema's form-factor enums: strings like "Micro ATX" must be
// normalized or validation would reject them at publication.
const FORM_FACTOR_ALIASES: Record<string, string> = {
    'atx': 'ATX',
    'micro atx': 'mATX',
    'matx': 'mATX',
    'microatx': 'mATX',
    'mini itx': 'mITX',
    'miniitx': 'mITX',
    'mitx': 'mITX',
    'itx': 'mITX',
    'extended atx': 'E-ATX',
    'eatx': 'E-ATX',
    'e-atx': 'E-ATX',
};

function normalizeFormFactor(value: string): string | undefined {
    return FORM_FACTOR_ALIASES[value.trim().toLowerCase()];
}

// Produces schema-valid case form factors: one recognized value becomes the
// string field; several become the preserved extra list `supportedFormFactors`
// (unknown keys are kept, Chapter 6 decides what becomes compatibility input).
function caseFormFactors(supported: string): { formFactor?: string; supportedFormFactors?: string[] } {
    const recognized = supported
        .split(',')
        .map(part => normalizeFormFactor(part))
        .filter((value): value is string => Boolean(value));
    const distinct = [...new Set(recognized)];
    if (distinct.length === 1) return { formFactor: distinct[0] };
    if (distinct.length > 1) return { supportedFormFactors: distinct };
    return {};
}

export function mapIcecatProduct(
    generalInfo: IcecatGeneralInfo,
    features: IcecatFeature[],
    operatorCategory: Category
): IcecatMappedProduct {
    const specs: Record<string, unknown> = {};
    let unmappedFeatureCount = 0;

    // The operator's manifest decides the category; the Icecat category is a
    // cross-check reported by icecatCategoryMismatch, not silently trusted.
    const type = operatorCategory;

    const mapping = FEATURE_MAP[type];
    const fieldNames = SPEC_FIELD_NAMES[type];
    for (const feature of features) {
        const transform = feature.name ? mapping[feature.name] : undefined;
        if (!transform || !feature.name) {
            if (feature.name) unmappedFeatureCount += 1;
            continue;
        }
        try {
            const value = transform(feature);
            if (value !== undefined) specs[fieldNames[feature.name] ?? feature.name] = value;
        } catch {
            // A malformed single feature must not fail the product mapping.
            unmappedFeatureCount += 1;
        }
    }

    // Feature-specific normalization into unit-explicit fields.
    if (type === 'RAM') {
        const layoutFeature = features.find(f => f.name === 'Memory layout (modules x size)');
        const moduleCount = parseModuleCount(layoutFeature?.value ?? layoutFeature?.presentationValue);
        if (moduleCount !== undefined) specs.moduleCount = moduleCount;
        // DDR data rates are advertised as MT/s; Icecat labels the value with
        // MHz. The rate is stored as transferRateMtS — a clock frequency in
        // MHz is a different measurement and is not fabricated.
    }
    if (type === 'Motherboard') {
        const x16 = specs.gpuSlots;
        if (typeof x16 === 'number' && x16 > 0) {
            specs.gpuSlots = ['PCIe x16 (Gen 4.x)'];
        }
        if (typeof specs.formFactor === 'string') {
            const normalized = normalizeFormFactor(specs.formFactor as string);
            if (normalized !== undefined) specs.formFactor = normalized;
        }
    }
    if (type === 'Case' && typeof specs.formFactor === 'string') {
        const { formFactor, supportedFormFactors } = caseFormFactors(specs.formFactor as string);
        delete specs.formFactor;
        if (formFactor !== undefined) specs.formFactor = formFactor;
        if (supportedFormFactors !== undefined) specs.supportedFormFactors = supportedFormFactors;
    }

    return {
        type,
        brand: generalInfo.Brand ?? '',
        modelName: generalInfo.ProductName ?? '',
        mpn: generalInfo.BrandPartCode || undefined,
        gtin: generalInfo.GTIN?.filter(Boolean),
        specs,
        unmappedFeatureCount,
    };
}

// Cross-check helper for the manifest: report when Icecat disagrees.
export function icecatCategoryMismatch(
    generalInfo: IcecatGeneralInfo,
    operatorCategory: Category
): string | null {
    const mapped = generalInfo.Category?.Name?.Value ? ICECAT_CATEGORY_MAP[generalInfo.Category.Name.Value] : undefined;
    if (generalInfo.Category?.Name?.Value && mapped !== operatorCategory) {
        return `Icecat category "${generalInfo.Category.Name.Value}" does not match manifest category "${operatorCategory}"`;
    }
    return null;
}

export function operatorCategoryFromType(type: string): Category | null {
    return canonicalCategory(type);
}
