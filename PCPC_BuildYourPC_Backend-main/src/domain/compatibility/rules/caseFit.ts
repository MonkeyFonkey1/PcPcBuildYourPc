import { canonicalCategory } from '../../catalog/categorySpecs';
import { ruleBlocksOnUnknown } from '../blockingRules';
import { getComponentFormFactor, getSpecNumber, normalizeCompatibilityValue } from '../componentAccessors';
import { ComponentRecord } from '../componentRecord';
import { CheckResult } from '../results';

// Larger board form factors do not fit smaller cases; a case always fits
// boards of its own size and smaller. Ranks replace the exact-equality check
// the legacy CompatibilityChecker.getCompatibleCases applies (a known defect
// this rule family corrects for the engine).
const FORM_FACTOR_RANK: Record<string, number> = {
    'mitx': 1,
    'matx': 2,
    'atx': 3,
    'e-atx': 4,
};

// Motherboard form factor vs supported case form factor, and GPU length vs
// the case clearance. Missing dimensions are explicit unknowns. GPU height
// and CPU cooler height are not checked yet: the Chapter 4 spec model has no
// GPU-height or case GPU-clearance field (see docs/chapters/06-compatibility-engine.md).
export function checkCaseFit(components: ComponentRecord[]): CheckResult[] {
    const motherboard = components.find(component => canonicalCategory(component.type) === 'Motherboard');
    const pcCase = components.find(component => canonicalCategory(component.type) === 'Case');
    const gpu = components.find(component => canonicalCategory(component.type) === 'GPU');
    if ((!motherboard && !gpu) || !pcCase) return [];

    const blockingFormFactor = ruleBlocksOnUnknown('case-form-factor');
    const blockingGpuLength = ruleBlocksOnUnknown('gpu-case-length');
    const results: CheckResult[] = [];

    if (motherboard) {
        const motherboardForm = getComponentFormFactor(motherboard);
        const caseForm = getComponentFormFactor(pcCase);
        const motherboardRank = motherboardForm ? FORM_FACTOR_RANK[motherboardForm] : undefined;
        const caseRank = caseForm ? FORM_FACTOR_RANK[caseForm] : undefined;

        if (motherboardRank === undefined || caseRank === undefined) {
            const missing = motherboardRank === undefined && caseRank === undefined
                ? `Motherboard (${motherboard.modelName}) and Case (${pcCase.modelName})`
                : motherboardRank === undefined
                    ? `Motherboard (${motherboard.modelName})`
                    : `Case (${pcCase.modelName})`;
            results.push({
                rule: 'case-form-factor',
                status: 'unknown',
                blocking: blockingFormFactor,
                explanation: `${missing} does not specify a form factor, so case fit cannot be confirmed.`,
                involved: [motherboard.modelName, pcCase.modelName],
            });
        } else if (caseRank < motherboardRank) {
            results.push({
                rule: 'case-form-factor',
                status: 'incompatible',
                blocking: blockingFormFactor,
                explanation: `Motherboard (${motherboard.modelName}) form factor ${motherboardForm} does not fit Case (${pcCase.modelName}) with form factor ${caseForm}.`,
                involved: [motherboard.modelName, pcCase.modelName],
            });
        } else {
            results.push({
                rule: 'case-form-factor',
                status: 'compatible',
                blocking: false,
                explanation: `Motherboard (${motherboard.modelName}) form factor ${motherboardForm} fits Case (${pcCase.modelName}) with form factor ${caseForm}.`,
                involved: [motherboard.modelName, pcCase.modelName],
            });
        }
    }

    if (gpu) {
        const gpuLengthMm = getSpecNumber(gpu, 'lengthMm');
        const maxGpuLengthMm = getSpecNumber(pcCase, 'maxGpuLengthMm');

        if (gpuLengthMm === undefined || maxGpuLengthMm === undefined) {
            const missing = gpuLengthMm === undefined && maxGpuLengthMm === undefined
                ? `GPU (${gpu.modelName}) and Case (${pcCase.modelName})`
                : gpuLengthMm === undefined
                    ? `GPU (${gpu.modelName})`
                    : `Case (${pcCase.modelName})`;
            results.push({
                rule: 'gpu-case-length',
                status: 'unknown',
                blocking: blockingGpuLength,
                explanation: `${missing} does not specify a GPU length clearance, so the fit cannot be confirmed.`,
                involved: [gpu.modelName, pcCase.modelName],
            });
        } else if (gpuLengthMm > maxGpuLengthMm) {
            results.push({
                rule: 'gpu-case-length',
                status: 'incompatible',
                blocking: blockingGpuLength,
                explanation: `GPU (${gpu.modelName}) length ${gpuLengthMm} mm exceeds the ${maxGpuLengthMm} mm clearance of Case (${pcCase.modelName}).`,
                involved: [gpu.modelName, pcCase.modelName],
            });
        } else {
            results.push({
                rule: 'gpu-case-length',
                status: 'compatible',
                blocking: false,
                explanation: `GPU (${gpu.modelName}) length ${gpuLengthMm} mm fits the ${maxGpuLengthMm} mm clearance of Case (${pcCase.modelName}).`,
                involved: [gpu.modelName, pcCase.modelName],
            });
        }
    }

    return results;
}
