import { canonicalCategory } from '../../catalog/categorySpecs';
import { ruleBlocksOnUnknown } from '../blockingRules';
import { getComponentSocket, getSocketSupport, getSpecNumber } from '../componentAccessors';
import { ComponentRecord } from '../componentRecord';
import { CheckResult } from '../results';

// CPU cooler socket support and cooler height vs the case clearance. This
// coverage does not exist in either legacy checker; it is written fresh for
// the engine. RAM clearance is not checked yet: neither the cooler nor the
// case spec model defines a normalized RAM-clearance field (documented gap,
// see docs/chapters/06-compatibility-engine.md).
export function checkCooler(components: ComponentRecord[]): CheckResult[] {
    const cooler = components.find(component => canonicalCategory(component.type) === 'CPU Cooler');
    if (!cooler) return [];

    const cpu = components.find(component => canonicalCategory(component.type) === 'CPU');
    const pcCase = components.find(component => canonicalCategory(component.type) === 'Case');
    if (!cpu && !pcCase) return [];

    const blockingSocket = ruleBlocksOnUnknown('cooler-socket');
    const blockingHeight = ruleBlocksOnUnknown('cooler-height');
    const results: CheckResult[] = [];

    if (cpu) {
        const cpuSocket = getComponentSocket(cpu);
        const socketSupport = getSocketSupport(cooler);

        if (!socketSupport) {
            results.push({
                rule: 'cooler-socket',
                status: 'unknown',
                blocking: blockingSocket,
                explanation: `CPU Cooler (${cooler.modelName}) does not specify supported sockets, so mounting compatibility cannot be confirmed.`,
                involved: [cooler.modelName, cpu.modelName],
            });
        } else if (!cpuSocket) {
            results.push({
                rule: 'cooler-socket',
                status: 'unknown',
                blocking: blockingSocket,
                explanation: `CPU (${cpu.modelName}) does not specify a socket, so cooler mounting compatibility cannot be confirmed.`,
                involved: [cooler.modelName, cpu.modelName],
            });
        } else if (!socketSupport.includes(cpuSocket)) {
            results.push({
                rule: 'cooler-socket',
                status: 'incompatible',
                blocking: blockingSocket,
                explanation: `CPU Cooler (${cooler.modelName}) supports ${socketSupport.join(', ')} and does not mount on the ${cpuSocket} socket of CPU (${cpu.modelName}).`,
                involved: [cooler.modelName, cpu.modelName],
            });
        } else {
            results.push({
                rule: 'cooler-socket',
                status: 'compatible',
                blocking: false,
                explanation: `CPU Cooler (${cooler.modelName}) mounts on the ${cpuSocket} socket of CPU (${cpu.modelName}).`,
                involved: [cooler.modelName, cpu.modelName],
            });
        }
    }

    if (pcCase) {
        const coolerHeightMm = getSpecNumber(cooler, 'coolerHeightMm');
        const maxCoolerHeightMm = getSpecNumber(pcCase, 'maxCpuCoolerHeightMm');

        if (coolerHeightMm === undefined || maxCoolerHeightMm === undefined) {
            const missing = coolerHeightMm === undefined && maxCoolerHeightMm === undefined
                ? `CPU Cooler (${cooler.modelName}) and Case (${pcCase.modelName})`
                : coolerHeightMm === undefined
                    ? `CPU Cooler (${cooler.modelName})`
                    : `Case (${pcCase.modelName})`;
            results.push({
                rule: 'cooler-height',
                status: 'unknown',
                blocking: blockingHeight,
                explanation: `${missing} does not specify a cooler height clearance, so the fit cannot be confirmed.`,
                involved: [cooler.modelName, pcCase.modelName],
            });
        } else if (coolerHeightMm > maxCoolerHeightMm) {
            results.push({
                rule: 'cooler-height',
                status: 'incompatible',
                blocking: blockingHeight,
                explanation: `CPU Cooler (${cooler.modelName}) height ${coolerHeightMm} mm exceeds the ${maxCoolerHeightMm} mm clearance of Case (${pcCase.modelName}).`,
                involved: [cooler.modelName, pcCase.modelName],
            });
        } else {
            results.push({
                rule: 'cooler-height',
                status: 'compatible',
                blocking: false,
                explanation: `CPU Cooler (${cooler.modelName}) height ${coolerHeightMm} mm fits the ${maxCoolerHeightMm} mm clearance of Case (${pcCase.modelName}).`,
                involved: [cooler.modelName, pcCase.modelName],
            });
        }
    }

    return results;
}
