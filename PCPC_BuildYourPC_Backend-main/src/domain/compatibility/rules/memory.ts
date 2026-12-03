import { canonicalCategory } from '../../catalog/categorySpecs';
import { ruleBlocksOnUnknown } from '../blockingRules';
import { getComponentMemoryType, getSpecNumber } from '../componentAccessors';
import { ComponentRecord } from '../componentRecord';
import { CheckResult } from '../results';

// Compare DDR generation, total kit capacity and module count against the motherboard.
export function checkMemory(components: ComponentRecord[]): CheckResult[] {
    const motherboard = components.find(component => canonicalCategory(component.type) === 'Motherboard');
    const ramList = components.filter(component => canonicalCategory(component.type) === 'RAM');
    if (!motherboard || ramList.length === 0) return [];

    const blockingMemoryType = ruleBlocksOnUnknown('ram-memory-type');
    const blockingCapacity = ruleBlocksOnUnknown('ram-capacity');
    const blockingModuleCount = ruleBlocksOnUnknown('ram-module-count');
    const results: CheckResult[] = [];

    const motherboardMemoryType = getComponentMemoryType(motherboard);
    for (const ram of ramList) {
        const ramMemoryType = getComponentMemoryType(ram);
        if (!ramMemoryType || !motherboardMemoryType) {
            const missing = !ramMemoryType && !motherboardMemoryType
                ? `RAM (${ram.modelName}) and Motherboard (${motherboard.modelName})`
                : !ramMemoryType
                    ? `RAM (${ram.modelName})`
                    : `Motherboard (${motherboard.modelName})`;
            results.push({
                rule: 'ram-memory-type',
                status: 'unknown',
                blocking: blockingMemoryType,
                explanation: `${missing} does not specify a DDR generation, so memory compatibility cannot be confirmed.`,
                involved: [ram.modelName, motherboard.modelName],
            });
        } else if (ramMemoryType !== motherboardMemoryType) {
            results.push({
                rule: 'ram-memory-type',
                status: 'incompatible',
                blocking: blockingMemoryType,
                explanation: `RAM (${ram.modelName}) uses ${ramMemoryType}, which is not supported by Motherboard (${motherboard.modelName}) with ${motherboardMemoryType}.`,
                involved: [ram.modelName, motherboard.modelName],
            });
        } else {
            results.push({
                rule: 'ram-memory-type',
                status: 'compatible',
                blocking: false,
                explanation: `RAM (${ram.modelName}) ${ramMemoryType} is supported by Motherboard (${motherboard.modelName}).`,
                involved: [ram.modelName, motherboard.modelName],
            });
        }
    }

    const memorySlots = getSpecNumber(motherboard, 'memorySlots');
    const maxMemoryGb = getSpecNumber(motherboard, 'maxMemoryGb');
    const capacityUnknown = ramList.filter(ram =>
        getSpecNumber(ram, 'capacityGb') === undefined);

    if (maxMemoryGb === undefined || capacityUnknown.length > 0) {
        const missing = maxMemoryGb === undefined
            ? `Motherboard (${motherboard.modelName}) does not specify a maximum memory capacity`
            : `RAM (${capacityUnknown.map(ram => ram.modelName).join(', ')}) does not specify total kit capacity`;
        results.push({
            rule: 'ram-capacity',
            status: 'unknown',
            blocking: blockingCapacity,
            explanation: `${missing}, so total capacity against the motherboard limit cannot be confirmed.`,
            involved: [motherboard.modelName, ...ramList.map(ram => ram.modelName)],
        });
    } else {
        const totalGb = ramList.reduce(
            (sum, ram) => sum + getSpecNumber(ram, 'capacityGb')!,
            0,
        );
        results.push({
            rule: 'ram-capacity',
            status: totalGb > maxMemoryGb ? 'incompatible' : 'compatible',
            blocking: blockingCapacity,
            explanation: totalGb > maxMemoryGb
                ? `Installed memory totals ${totalGb} GB, exceeding the ${maxMemoryGb} GB maximum of Motherboard (${motherboard.modelName}).`
                : `Installed memory totals ${totalGb} GB within the ${maxMemoryGb} GB maximum of Motherboard (${motherboard.modelName}).`,
            involved: [motherboard.modelName, ...ramList.map(ram => ram.modelName)],
        });
    }

    const moduleCountUnknown = ramList.filter(ram => getSpecNumber(ram, 'moduleCount') === undefined);
    if (memorySlots === undefined || moduleCountUnknown.length > 0) {
        const missing = memorySlots === undefined
            ? `Motherboard (${motherboard.modelName}) does not specify a memory slot count`
            : `RAM (${moduleCountUnknown.map(ram => ram.modelName).join(', ')}) does not specify a module count`;
        results.push({
            rule: 'ram-module-count',
            status: 'unknown',
            blocking: blockingModuleCount,
            explanation: `${missing}, so module fit against the available slots cannot be confirmed.`,
            involved: [motherboard.modelName, ...ramList.map(ram => ram.modelName)],
        });
    } else {
        const moduleTotal = ramList.reduce((sum, ram) => sum + getSpecNumber(ram, 'moduleCount')!, 0);
        results.push({
            rule: 'ram-module-count',
            status: moduleTotal > memorySlots ? 'incompatible' : 'compatible',
            blocking: blockingModuleCount,
            explanation: moduleTotal > memorySlots
                ? `Installed memory uses ${moduleTotal} modules, exceeding the ${memorySlots} slots of Motherboard (${motherboard.modelName}).`
                : `Installed memory uses ${moduleTotal} of the ${memorySlots} slots of Motherboard (${motherboard.modelName}).`,
            involved: [motherboard.modelName, ...ramList.map(ram => ram.modelName)],
        });
    }

    return results;
}
