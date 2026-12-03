import { canonicalCategory } from '../../catalog/categorySpecs';
import { ruleBlocksOnUnknown } from '../blockingRules';
import { getSpecNumber, normalizeCompatibilityValue } from '../componentAccessors';
import { ComponentRecord } from '../componentRecord';
import { CheckResult } from '../results';

type M2Slot = { protocols: string[]; lengthsMm: number[] };

function assignSlots(choices: number[][], slotCount: number): boolean {
    const assigned = Array<number>(slotCount).fill(-1);
    function assign(drive: number, visited: Set<number>): boolean {
        for (const slot of choices[drive]) {
            if (visited.has(slot)) continue;
            visited.add(slot);
            if (assigned[slot] < 0 || assign(assigned[slot], visited)) {
                assigned[slot] = drive;
                return true;
            }
        }
        return false;
    }
    return choices.every((_, drive) => assign(drive, new Set()));
}

function fitResult(rule: string, parts: ComponentRecord[], fits: boolean | undefined, subject: string): CheckResult {
    const involved = parts.map(part => part.modelName);
    return {
        rule, involved,
        status: fits === undefined ? 'unknown' : fits ? 'compatible' : 'incompatible',
        blocking: fits === undefined && ruleBlocksOnUnknown(rule),
        explanation: `${subject} for ${involved.join(', ')}: ${fits === undefined ? 'specifications missing' : fits ? 'fits' : 'does not fit'}.`,
    };
}

// Storage drives vs motherboard SATA ports and M.2/NVMe slots, counting all
// installed drives against the available connectors. This coverage previously
// existed only in AICompatibilityChecker (the manual path had storage rules
// disabled); the engine applies it consistently to every build path. Drive
// interfaces are read from the normalized Chapter 4 `interface` field, never
// parsed from loose strings.
export function checkStorage(components: ComponentRecord[]): CheckResult[] {
    const motherboard = components.find(component => canonicalCategory(component.type) === 'Motherboard');
    const storages = components.filter(component => canonicalCategory(component.type) === 'Storage');
    const pcCase = components.find(component => canonicalCategory(component.type) === 'Case');
    if ((!motherboard && !pcCase) || storages.length === 0) return [];

    const blockingInterface = ruleBlocksOnUnknown('storage-interface');
    const blockingPorts = ruleBlocksOnUnknown('storage-ports');
    const results: CheckResult[] = [];

    const sataDrives: ComponentRecord[] = [];
    const nvmeDrives: ComponentRecord[] = [];
    const m2SataDrives: ComponentRecord[] = [];
    const unclearDrives: ComponentRecord[] = [];

    for (const storage of storages) {
        const storageInterface = normalizeCompatibilityValue(storage.specs?.interface);
        const formFactor = normalizeCompatibilityValue(storage.specs?.formFactor);
        const isM2 = Boolean(formFactor?.includes('m.2') || storageInterface?.includes('m.2'));
        if (isM2 && storageInterface?.includes('sata')) {
            m2SataDrives.push(storage);
        } else if (!storageInterface) {
            unclearDrives.push(storage);
        } else if (storageInterface.includes('sata')) {
            sataDrives.push(storage);
        } else if (storageInterface.includes('nvme') && (isM2 || formFactor === undefined)) {
            nvmeDrives.push(storage);
        } else {
            unclearDrives.push(storage);
        }
    }

    if (pcCase && sataDrives.length > 0) {
        const bays: unknown = pcCase.specs?.driveBayFormFactors;
        const formats = sataDrives.map(drive => normalizeCompatibilityValue(drive.specs?.formFactor));
        const fits = Array.isArray(bays) && formats.every(Boolean)
            ? assignSlots(formats.map(format => bays.flatMap((bay, index) => bay === format ? [index] : [])), bays.length)
            : undefined;
        results.push(fitResult('storage-case-bays', [pcCase, ...sataDrives], fits, 'Storage drive bay fit'));
    }
    if (!motherboard) return results;

    const m2Drives = [...nvmeDrives, ...m2SataDrives];
    const slots = motherboard.specs?.m2Slots as M2Slot[] | undefined;
    if (m2Drives.length > 0) {
        const lengths = m2Drives.map(drive => getSpecNumber(drive, 'lengthMm'));
        const fits = Array.isArray(slots) && lengths.every(length => length !== undefined)
            ? assignSlots(m2Drives.map((_, drive) => slots.flatMap((slot, index) =>
                slot.protocols?.includes(drive < nvmeDrives.length ? 'NVMe' : 'SATA') &&
                    slot.lengthsMm?.includes(lengths[drive]!) ? [index] : []
            )), slots.length)
            : undefined;
        results.push(fitResult('storage-m2-fit', [motherboard, ...m2Drives], fits, 'M.2 slot protocol and length'));
    }

    if (unclearDrives.length > 0) {
        const named = unclearDrives.map(storage => storage.modelName).join(', ');
        results.push({
            rule: 'storage-interface',
            status: 'unknown',
            blocking: blockingInterface,
            explanation: `Storage (${named}) cannot be assigned to a verified drive connection. M.2 SATA support requires slot protocol data.`,
            involved: [motherboard.modelName, ...unclearDrives.map(storage => storage.modelName)],
        });
    }

    if (sataDrives.length > 0) {
        const sataPorts = getSpecNumber(motherboard, 'sataPorts');
        if (sataPorts === undefined) {
            results.push({
                rule: 'storage-ports',
                status: 'unknown',
                blocking: blockingPorts,
                explanation: `Motherboard (${motherboard.modelName}) does not specify a SATA port count for the SATA drive(s) (${sataDrives.map(storage => storage.modelName).join(', ')}), so the fit cannot be confirmed.`,
                involved: [motherboard.modelName, ...sataDrives.map(storage => storage.modelName)],
            });
        } else {
            results.push({
                rule: 'storage-ports',
                status: sataDrives.length > sataPorts ? 'incompatible' : 'compatible',
                blocking: blockingPorts,
                explanation: sataDrives.length > sataPorts
                    ? `The build uses ${sataDrives.length} SATA drive(s), exceeding the ${sataPorts} SATA ports of Motherboard (${motherboard.modelName}).`
                    : `The build uses ${sataDrives.length} of the ${sataPorts} SATA ports of Motherboard (${motherboard.modelName}).`,
                involved: [motherboard.modelName, ...sataDrives.map(storage => storage.modelName)],
            });
        }
    }

    if (nvmeDrives.length > 0 && !Array.isArray(slots)) {
        const nvmeSlots = getSpecNumber(motherboard, 'nvmeSlots');
        if (nvmeSlots === undefined) {
            results.push({
                rule: 'storage-ports',
                status: 'unknown',
                blocking: blockingPorts,
                explanation: `Motherboard (${motherboard.modelName}) does not specify an M.2/NVMe slot count for the NVMe drive(s) (${nvmeDrives.map(storage => storage.modelName).join(', ')}), so the fit cannot be confirmed.`,
                involved: [motherboard.modelName, ...nvmeDrives.map(storage => storage.modelName)],
            });
        } else {
            results.push({
                rule: 'storage-ports',
                status: nvmeDrives.length > nvmeSlots ? 'incompatible' : 'compatible',
                blocking: blockingPorts,
                explanation: nvmeDrives.length > nvmeSlots
                    ? `The build uses ${nvmeDrives.length} NVMe drive(s), exceeding the ${nvmeSlots} M.2 slots of Motherboard (${motherboard.modelName}).`
                    : `The build uses ${nvmeDrives.length} of the ${nvmeSlots} M.2 slots of Motherboard (${motherboard.modelName}).`,
                involved: [motherboard.modelName, ...nvmeDrives.map(storage => storage.modelName)],
            });
        }
    }

    return results;
}
