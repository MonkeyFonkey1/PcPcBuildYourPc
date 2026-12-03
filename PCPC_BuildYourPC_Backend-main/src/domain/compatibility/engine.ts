import { aggregateCheckResults, BuildCompatibilityReport, CheckResult } from './results';
import { canonicalCategory } from '../catalog/categorySpecs';
import { ComponentRecord } from './componentRecord';
import { checkCpuMotherboard } from './rules/cpuMotherboard';
import { checkMemory } from './rules/memory';
import { checkCaseFit } from './rules/caseFit';
import { checkStorage } from './rules/storage';
import { checkPsu } from './rules/psu';
import { checkCooler } from './rules/cooler';
import { checkPhysicalFit } from './rules/physicalFit';

// Unified compatibility engine facade (Chapter 6). One engine serves manual
// builds, automatic selection and replacement; the legacy
// CompatibilityChecker and AICompatibilityChecker were removed in stage 4
// after all callers switched over.

type BuildRule = (components: ComponentRecord[]) => CheckResult[];

const BUILD_RULES: BuildRule[] = [
    checkCpuMotherboard,
    checkMemory,
    checkCaseFit,
    checkStorage,
    checkPsu,
    checkCooler,
    checkPhysicalFit,
];

export function checkBuild(components: ComponentRecord[]): BuildCompatibilityReport {
    const results = BUILD_RULES.flatMap(rule => rule(components));

    return aggregateCheckResults(results);
}

// These categories can have multiple installed parts. A picker adds a candidate
// to those categories and substitutes the candidate for a singleton.
export function isMultiComponentCategory(category: string | null): boolean {
    return category === 'RAM' || category === 'Storage' || category === 'Case Fan';
}

export function supportsCompatibleFiltering(category: string): boolean {
    const canonical = canonicalCategory(category);
    return canonical !== null && canonical !== 'Case Fan';
}

export function listCompatible(
    category: string,
    buildComponents: ComponentRecord[],
    candidates: ComponentRecord[],
): ComponentRecord[] {
    const canonical = canonicalCategory(category);
    if (!supportsCompatibleFiltering(category)) {
        throw new Error(`listCompatible is not implemented yet for category '${category}'`);
    }

    const remaining = isMultiComponentCategory(canonical)
        ? buildComponents
        : buildComponents.filter(component => canonicalCategory(component.type) !== canonical);
    return candidates.filter(candidate => {
        if (canonicalCategory(candidate.type) !== canonical) return false;
        const { results } = checkBuild([...remaining, candidate]);
        return !results.some(result =>
            result.status === 'incompatible'
            && result.involved.includes(candidate.modelName)
        );
    });
}
