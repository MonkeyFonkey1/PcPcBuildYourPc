// Deterministic Stage 4 ranking (Chapter 8 stage 4, prompt 2).
//
// Each ranking priority maps to exactly one evidence source drawn from the
// same candidate and offer data every other check uses. A priority with no
// credible catalogue evidence contributes nothing to the order and is
// explained as a gap; the comparison then falls through to the next
// priority and, in the end, to the exact parts total with the stable
// component-id tie-breakers. Clock speeds, model names and VRAM are never
// treated as measured workload performance: the catalogue has no benchmark
// or noise data yet, so 'performance' and 'quietness' are documented gaps,
// and 'upgradability' uses only expansion facts a complete build can verify
// from its own component records (free RAM slots, free M.2 slots, free GPU
// slots). When measured evidence is added to the catalogue, a new factor
// slots into `comparePriorities` without touching the search.

import { ComponentRecord } from '../compatibility/componentRecord';
import { canonicalCategory } from '../catalog/categorySpecs';

export const RANKING_PRIORITIES = ['price', 'performance', 'quietness', 'upgradability'] as const;
export type RankingPriority = (typeof RANKING_PRIORITIES)[number];

export function isRankingPriority(value: unknown): value is RankingPriority {
    return typeof value === 'string' && (RANKING_PRIORITIES as readonly string[]).includes(value);
}

// Expansion evidence for one candidate build. Every field is optional: an
// absent field means the catalogue does not show that fact for the build.
export interface UpgradabilityEvidence {
    // Motherboard memory slots minus the installed kit's module count.
    freeMemorySlots?: number;
    // Motherboard M.2 slots minus the installed NVMe/M.2 storage parts.
    freeM2Slots?: number;
    // Motherboard GPU slots minus the installed GPU parts.
    freeGpuSlots?: number;
}

function isWholeNumber(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

// Pure: component records of one complete candidate in, expansion evidence
// out. Any unknown fact leaves the affected field undefined, and a build
// with incomplete evidence is never compared on upgradability.
export function upgradabilityEvidence(records: ComponentRecord[]): UpgradabilityEvidence {
    const motherboard = records.find(record => canonicalCategory(record.type) === 'Motherboard');
    const evidence: UpgradabilityEvidence = {};

    const memorySlots = motherboard?.specs.memorySlots;
    if (isWholeNumber(memorySlots)) {
        const moduleCount = records
            .filter(record => canonicalCategory(record.type) === 'RAM')
            .reduce((total, record) => total
                + (isWholeNumber(record.specs.moduleCount) ? record.specs.moduleCount : Number.NaN), 0);
        if (Number.isSafeInteger(moduleCount)) {
            evidence.freeMemorySlots = Math.max(0, memorySlots - moduleCount);
        }
    }

    if (motherboard && Array.isArray(motherboard.specs.m2Slots)) {
        let nvmeStorageCount = 0;
        let evidenceKnown = true;
        for (const record of records.filter(entry => canonicalCategory(entry.type) === 'Storage')) {
            const interfaceName = record.specs.interface;
            if (typeof interfaceName === 'string' && /M\.2|NVMe/i.test(interfaceName)) {
                nvmeStorageCount += 1;
            } else if (typeof interfaceName !== 'string') {
                // An unknown storage interface could be occupying an M.2
                // slot; the fact is not established, so the gap is honest.
                evidenceKnown = false;
            }
        }
        if (evidenceKnown) {
            evidence.freeM2Slots = Math.max(0, motherboard.specs.m2Slots.length - nvmeStorageCount);
        }
    }

    if (motherboard && Array.isArray(motherboard.specs.gpuSlots)) {
        const gpuCount = records.filter(record => canonicalCategory(record.type) === 'GPU').length;
        evidence.freeGpuSlots = Math.max(0, motherboard.specs.gpuSlots.length - gpuCount);
    }

    return evidence;
}

export function hasFullUpgradabilityEvidence(evidence: UpgradabilityEvidence): boolean {
    return evidence.freeMemorySlots !== undefined
        && evidence.freeM2Slots !== undefined
        && evidence.freeGpuSlots !== undefined;
}

// Higher free expansion wins. Partial or missing evidence on either side
// yields 0: the priority falls through to the next one instead of guessing.
export function compareUpgradability(a: UpgradabilityEvidence, b: UpgradabilityEvidence): number {
    if (!hasFullUpgradabilityEvidence(a) || !hasFullUpgradabilityEvidence(b)) return 0;
    for (const key of ['freeMemorySlots', 'freeM2Slots', 'freeGpuSlots'] as const) {
        if (a[key] !== b[key]) return b[key]! - a[key]!;
    }
    return 0;
}

// A stable, user-facing explanation for a priority that cannot reorder
// candidates yet. Returns null for priorities with evidence.
export function rankingGapExplanation(priority: RankingPriority): string | null {
    switch (priority) {
        case 'performance':
            return "'performance' ranking needs measured workload benchmarks, which the catalogue does not have yet; it falls back to the next priority";
        case 'quietness':
            return "'quietness' ranking needs measured noise data (dBA), which the catalogue does not have yet; it falls back to the next priority";
        default:
            return null;
    }
}

export function upgradabilityRankingReason(evidence: UpgradabilityEvidence): string {
    if (!hasFullUpgradabilityEvidence(evidence)) {
        return "'upgradability' ranking needs expansion facts (RAM slots, M.2 slots, GPU slots) that the catalogue does not show completely; it falls back to the next priority";
    }
    return `Free expansion: ${evidence.freeMemorySlots} free RAM slot(s), `
        + `${evidence.freeM2Slots} free M.2 slot(s), ${evidence.freeGpuSlots} free GPU slot(s).`;
}
