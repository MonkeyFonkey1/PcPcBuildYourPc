// Policy table for unknown outcomes (Chapter 6, owner-approved decision):
// a rule whose critical information is missing reports 'unknown' with this
// blocking value. Blocking unknowns stop automatic selection; manual builds
// only warn instead of failing validation. Missing prices are not a
// compatibility concern and never appear here.

export const BLOCKING_RULES: Record<string, boolean> = {
    'ram-module-format': true,
    'cooler-ram-clearance': true,
    'gpu-case-height': true,
    'psu-case-form-factor': true,
    'psu-case-length': true,
    'storage-m2-fit': true,
    'storage-case-bays': true,
    'cpu-socket': true,
    'cpu-bios': true,
    'ram-memory-type': true,
    'ram-capacity': true,
    'ram-module-count': true,
    'case-form-factor': true,
    'gpu-case-length': true,
    'storage-interface': true,
    'storage-ports': true,
    'psu-wattage': true,
    'psu-connectors': true,
    'cooler-socket': true,
    'cooler-height': true,
};

export function ruleBlocksOnUnknown(rule: string): boolean {
    return BLOCKING_RULES[rule] ?? false;
}
