import { canonicalCategory } from '../../catalog/categorySpecs';
import { getSpecNumber, normalizeCompatibilityValue } from '../componentAccessors';
import { ComponentRecord } from '../componentRecord';
import { ruleBlocksOnUnknown } from '../blockingRules';
import { CheckResult } from '../results';

function result(rule: string, parts: ComponentRecord[], fits: boolean | undefined, requirement: string): CheckResult {
    const involved = parts.map(part => part.modelName);
    const status = fits === undefined ? 'unknown' : fits ? 'compatible' : 'incompatible';
    return {
        rule, involved, status, blocking: status === 'unknown' && ruleBlocksOnUnknown(rule),
        explanation: `${requirement} for ${involved.join(' and ')}: ${fits === undefined ? 'specifications missing' : fits ? 'fits' : 'does not fit'}.`,
    };
}

function withinLimit(part: ComponentRecord, key: string, host: ComponentRecord, maxKey: string): boolean | undefined {
    const size = getSpecNumber(part, key);
    const limit = getSpecNumber(host, maxKey);
    return size === undefined || limit === undefined ? undefined : size <= limit;
}

export function checkPhysicalFit(parts: ComponentRecord[]): CheckResult[] {
    const byCategory = (category: string) => parts.filter(part => canonicalCategory(part.type) === category);
    const [motherboard] = byCategory('Motherboard');
    const [pcCase] = byCategory('Case');
    const [gpu] = byCategory('GPU');
    const [psu] = byCategory('PSU');
    const [cooler] = byCategory('CPU Cooler');
    const results: CheckResult[] = [];

    for (const ram of byCategory('RAM')) {
        if (motherboard) {
            const module = normalizeCompatibilityValue(ram.specs?.moduleFormat);
            const socket = normalizeCompatibilityValue(motherboard.specs?.memoryModuleFormat);
            results.push(result('ram-module-format', [ram, motherboard],
                module && socket ? module === socket : undefined, 'RAM module format'));
        }
        if (cooler) {
            results.push(result('cooler-ram-clearance', [cooler, ram],
                withinLimit(ram, 'heightMm', cooler, 'maxRamHeightMm'), 'Cooler RAM clearance'));
        }
    }

    if (gpu && pcCase) {
        results.push(result('gpu-case-height', [gpu, pcCase],
            withinLimit(gpu, 'heightMm', pcCase, 'maxGpuHeightMm'), 'GPU height clearance'));
    }
    if (psu && pcCase) {
        const form = normalizeCompatibilityValue(psu.specs?.formFactor);
        const supported: unknown = pcCase.specs?.psuFormFactors;
        results.push(result('psu-case-form-factor', [psu, pcCase],
            form && Array.isArray(supported) ? supported.some(value => normalizeCompatibilityValue(value) === form) : undefined,
            'PSU case mounting format'));
        results.push(result('psu-case-length', [psu, pcCase],
            withinLimit(psu, 'lengthMm', pcCase, 'maxPsuLengthMm'), 'PSU length clearance'));
    }

    return results;
}
