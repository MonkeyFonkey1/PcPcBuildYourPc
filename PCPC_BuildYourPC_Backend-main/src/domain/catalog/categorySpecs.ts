import Joi from 'joi';

// Category-specific specification structures for the new data model.
//
// Conventions (documented in docs/chapters/04-data-model.md):
// - Lengths/dimensions are millimetres; power fields are watts; memory
//   capacity is GB (decimal, as retail-labelled); module count is separate.
// - RAM transfer rate is MT/s; a clock frequency in MHz is a distinct field.
// - Storage interface (protocol) is distinct from the physical form factor.
// - Missing information stays undefined (unknown) — never zero, never
//   fabricated to satisfy the schema.
// - Unknown extra keys are preserved, not stripped: Chapter 6 decides which
//   additional fields become compatibility inputs.

export const CANONICAL_CATEGORIES = [
    'CPU',
    'RAM',
    'Motherboard',
    'GPU',
    'Storage',
    'PSU',
    'Case',
    'CPU Cooler',
    'Case Fan',
] as const;

export type Category = (typeof CANONICAL_CATEGORIES)[number];

// Historical records and the UI use variant names. Mapping is applied at the
// boundary (validation/migration), never by mutating historical saved builds.
const CATEGORY_ALIASES: Record<string, Category> = {
    'PC Case': 'Case',
    'Power Supply': 'PSU',
    'PSU': 'PSU',
    'SSD': 'Storage',
    'HDD': 'Storage',
};

export function canonicalCategory(type: string): Category | null {
    if ((CANONICAL_CATEGORIES as readonly string[]).includes(type)) {
        return type as Category;
    }
    return CATEGORY_ALIASES[type] ?? null;
}

const positiveInt = Joi.number().integer().min(1);
const nonNegativeInt = Joi.number().integer().min(0);

const cpuSpecs = Joi.object({
    socket: Joi.string(),
    cores: positiveInt,
    threads: positiveInt,
    baseClockMhz: positiveInt,
    boostClockMhz: positiveInt,
    tdpWatts: positiveInt,
    integratedGpu: Joi.boolean(),
    memoryTypes: Joi.array().items(Joi.string()),
});

const motherboardSpecs = Joi.object({
    socket: Joi.string(),
    chipset: Joi.string(),
    // Complete CPU model list for the motherboard firmware known to be installed.
    biosSupportedCpuModels: Joi.array().items(Joi.string().trim().min(1)).min(1),
    formFactor: Joi.string().valid('ATX', 'mATX', 'mITX', 'E-ATX'),
    memoryType: Joi.string(),
    memorySlots: positiveInt,
    maxMemoryGb: positiveInt,
    gpuSlots: Joi.array().items(Joi.string()),
    sataPorts: nonNegativeInt,
    nvmeSlots: nonNegativeInt,
});

const ramSpecs = Joi.object({
    memoryType: Joi.string().valid('DDR3', 'DDR4', 'DDR5'),
    capacityGb: positiveInt, // Total capacity of the kit.
    moduleCount: positiveInt,
    // Transfer rate (MT/s) and clock (MHz) are different measurements.
    transferRateMtS: positiveInt,
    baseClockMhz: positiveInt,
});

const gpuSpecs = Joi.object({
    gpuChipset: Joi.string(),
    vramGb: positiveInt,
    vramType: Joi.string(),
    lengthMm: positiveInt,
    tdpWatts: positiveInt,
});

const storageSpecs = Joi.object({
    // Protocol vs physical format are separate fields.
    interface: Joi.string(),
    formFactor: Joi.string(),
    capacityGb: positiveInt,
    readSpeedMbS: positiveInt,
    writeSpeedMbS: positiveInt,
});

const psuSpecs = Joi.object({
    wattage: positiveInt,
    efficiencyCertification: Joi.string(),
    modular: Joi.boolean(),
    lengthMm: positiveInt,
});

const caseSpecs = Joi.object({
    formFactor: Joi.string().valid('ATX', 'mATX', 'mITX', 'E-ATX'),
    maxGpuLengthMm: positiveInt,
    maxCpuCoolerHeightMm: positiveInt,
    driveBays: nonNegativeInt,
});

const cpuCoolerSpecs = Joi.object({
    socketSupport: Joi.array().items(Joi.string()),
    coolerHeightMm: positiveInt,
    tdpCapacityWatts: positiveInt,
});

const caseFanSpecs = Joi.object({
    fanSizeMm: positiveInt,
});

const VALIDATORS: Record<Category, Joi.ObjectSchema> = {
    'CPU': cpuSpecs,
    'Motherboard': motherboardSpecs,
    'RAM': ramSpecs,
    'GPU': gpuSpecs,
    'Storage': storageSpecs,
    'PSU': psuSpecs,
    'Case': caseSpecs,
    'CPU Cooler': cpuCoolerSpecs,
    'Case Fan': caseFanSpecs,
};

export interface SpecsValidationResult {
    ok: boolean;
    // Category-unknown input is reported instead of silently accepted.
    issues: string[];
}

// Validates known fields when present. Absent fields stay unknown; the
// validator never demands fabricated values.
export function validateSpecs(category: Category, specs: unknown): SpecsValidationResult {
    if (specs === undefined || specs === null) {
        return { ok: true, issues: [] };
    }
    if (typeof specs !== 'object' || Array.isArray(specs)) {
        return { ok: false, issues: ['specs must be an object'] };
    }

    const { error } = VALIDATORS[category].validate(specs, {
        abortEarly: false,
        allowUnknown: true,
        // This function validates without replacing the stored input.
        convert: false,
    });

    return {
        ok: !error,
        issues: error?.details.map(detail => detail.message) ?? [],
    };
}

// Guards against a category value the model does not recognize at all.
export function isKnownCategory(type: string): boolean {
    return canonicalCategory(type) !== null;
}
