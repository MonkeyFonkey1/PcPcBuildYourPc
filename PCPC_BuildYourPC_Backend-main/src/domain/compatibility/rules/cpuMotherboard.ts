import { canonicalCategory } from '../../catalog/categorySpecs';
import { ruleBlocksOnUnknown } from '../blockingRules';
import { getComponentSocket } from '../componentAccessors';
import { ComponentRecord } from '../componentRecord';
import { CheckResult } from '../results';

export const CPU_SOCKET_RULE = 'cpu-socket';

export function checkCpuMotherboard(components: ComponentRecord[]): CheckResult[] {
    const cpu = components.find(component => canonicalCategory(component.type) === 'CPU');
    const motherboard = components.find(component => canonicalCategory(component.type) === 'Motherboard');
    if (!cpu || !motherboard) return [];

    const cpuSocket = getComponentSocket(cpu);
    const motherboardSocket = getComponentSocket(motherboard);
    const blocking = ruleBlocksOnUnknown(CPU_SOCKET_RULE);

    if (!cpuSocket || !motherboardSocket) {
        const missing = !cpuSocket && !motherboardSocket
            ? `CPU (${cpu.modelName}) and Motherboard (${motherboard.modelName})`
            : !cpuSocket
                ? `CPU (${cpu.modelName})`
                : `Motherboard (${motherboard.modelName})`;
        return [{
            rule: CPU_SOCKET_RULE,
            status: 'unknown',
            blocking,
            explanation: `${missing} does not specify a socket, so socket compatibility cannot be confirmed.`,
            involved: [cpu.modelName, motherboard.modelName],
        }];
    }

    if (cpuSocket !== motherboardSocket) {
        return [{
            rule: CPU_SOCKET_RULE,
            status: 'incompatible',
            blocking,
            explanation: `CPU (${cpu.modelName}) uses socket ${cpuSocket}, which is not supported by Motherboard (${motherboard.modelName}) with socket ${motherboardSocket}.`,
            involved: [cpu.modelName, motherboard.modelName],
        }];
    }

    return [{
        rule: CPU_SOCKET_RULE,
        status: 'compatible',
        blocking: false,
        explanation: `CPU (${cpu.modelName}) socket ${cpuSocket} is supported by Motherboard (${motherboard.modelName}).`,
        involved: [cpu.modelName, motherboard.modelName],
    }];
}
