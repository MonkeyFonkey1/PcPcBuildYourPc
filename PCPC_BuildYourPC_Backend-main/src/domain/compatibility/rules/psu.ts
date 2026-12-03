import { canonicalCategory } from '../../catalog/categorySpecs';
import { ruleBlocksOnUnknown } from '../blockingRules';
import { getConnectors, getPowerDrawWatts, getWattage } from '../componentAccessors';
import { ComponentRecord } from '../componentRecord';
import { CheckResult } from '../results';

// Headroom policy over the CPU+GPU draw: the 30% margin covers the rest of
// the system (motherboard, RAM, storage, fans) plus transient power spikes.
// CPU and GPU draw come from the normalized accessors, never raw parseInt.
const OVERHEAD_FACTOR = 1.3;

export const PSU_WATTAGE_RULE = 'psu-wattage';
export const PSU_CONNECTORS_RULE = 'psu-connectors';

// PSU wattage headroom and connector requirements. A missing wattage or an
// unknown component draw is an explicit blocking unknown, never a silent
// compatible. Check published connector inventories when present. If both
// records lack those optional fields, the connector check is unavailable.
export function checkPsu(components: ComponentRecord[]): CheckResult[] {
    const psu = components.find(component => canonicalCategory(component.type) === 'PSU');
    if (!psu) return [];

    const cpu = components.find(component => canonicalCategory(component.type) === 'CPU');
    const gpu = components.find(component => canonicalCategory(component.type) === 'GPU');
    if (!cpu && !gpu) return [];

    const blockingWattage = ruleBlocksOnUnknown(PSU_WATTAGE_RULE);
    const blockingConnectors = ruleBlocksOnUnknown(PSU_CONNECTORS_RULE);
    const results: CheckResult[] = [];

    const wattage = getWattage(psu);
    const cpuWatts = cpu ? getPowerDrawWatts(cpu) : undefined;
    const gpuWatts = gpu ? getPowerDrawWatts(gpu) : undefined;

    if (wattage === undefined) {
        results.push({
            rule: PSU_WATTAGE_RULE,
            status: 'unknown',
            blocking: blockingWattage,
            explanation: `PSU (${psu.modelName}) does not specify a wattage, so power headroom cannot be confirmed.`,
            involved: [psu.modelName, ...[cpu, gpu].filter(Boolean).map(part => part!.modelName)],
        });
    } else if ((cpu && cpuWatts === undefined) || (gpu && gpuWatts === undefined)) {
        const unknownDraw = [cpu, gpu].filter(part => part && getPowerDrawWatts(part) === undefined);
        results.push({
            rule: PSU_WATTAGE_RULE,
            status: 'unknown',
            blocking: blockingWattage,
            explanation: `Power draw is not specified for ${unknownDraw.map(part => part!.modelName).join(', ')}, so the required PSU headroom cannot be confirmed.`,
            involved: [psu.modelName, ...unknownDraw.map(part => part!.modelName)],
        });
    } else {
        const componentDraw = (cpuWatts ?? 0) + (gpuWatts ?? 0);
        const requiredWatts = Math.ceil(componentDraw * OVERHEAD_FACTOR);
        results.push({
            rule: PSU_WATTAGE_RULE,
            status: wattage < requiredWatts ? 'incompatible' : 'compatible',
            blocking: blockingWattage,
            explanation: wattage < requiredWatts
                ? `PSU (${psu.modelName}) provides ${wattage} W, below the required ${requiredWatts} W (CPU/GPU draw ${componentDraw} W plus the ${Math.round((OVERHEAD_FACTOR - 1) * 100)}% system headroom margin).`
                : `PSU (${psu.modelName}) provides ${wattage} W for a required ${requiredWatts} W (CPU/GPU draw ${componentDraw} W plus the ${Math.round((OVERHEAD_FACTOR - 1) * 100)}% system headroom margin).`,
            involved: [psu.modelName, ...[cpu, gpu].filter(Boolean).map(part => part!.modelName)],
        });
    }

    if (gpu) {
        const requiredConnectors = getConnectors(gpu, 'powerConnectors');
        const availableConnectors = getConnectors(psu, 'connectors');

        if (requiredConnectors?.length === 0) {
            results.push({
                rule: PSU_CONNECTORS_RULE,
                status: 'compatible',
                blocking: false,
                explanation: `GPU (${gpu.modelName}) requires no auxiliary PSU connectors.`,
                involved: [psu.modelName, gpu.modelName],
            });
        } else if (requiredConnectors && availableConnectors) {
            const remaining = [...availableConnectors];
            const missing = requiredConnectors.filter(connector => {
                let index = remaining.indexOf(connector);
                if (index === -1 && (connector === 'pcie-6-pin' || connector === 'pcie-8-pin')) {
                    index = remaining.indexOf('pcie-6+2-pin');
                }
                if (index === -1) return true;
                remaining.splice(index, 1);
                return false;
            });
            results.push({
                rule: PSU_CONNECTORS_RULE,
                status: missing.length > 0 ? 'incompatible' : 'compatible',
                blocking: false,
                explanation: missing.length > 0
                    ? `PSU (${psu.modelName}) does not provide the ${missing.join(', ')} connector(s) required by GPU (${gpu.modelName}).`
                    : `PSU (${psu.modelName}) provides all connectors required by GPU (${gpu.modelName}).`,
                involved: [psu.modelName, gpu.modelName],
            });
        } else {
            results.push({
                rule: PSU_CONNECTORS_RULE,
                status: 'unknown',
                blocking: blockingConnectors,
                explanation: `Connector compatibility between PSU (${psu.modelName}) and GPU (${gpu.modelName}) cannot be confirmed from the available specs.`,
                involved: [psu.modelName, gpu.modelName],
            });
        }
    }

    return results;
}
