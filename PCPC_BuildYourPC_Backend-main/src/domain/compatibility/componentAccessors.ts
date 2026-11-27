type ComponentLike = {
    socket?: unknown;
    specs?: Record<string, any> | null;
};

export function normalizeCompatibilityValue(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined;

    const normalized = value.trim().toLowerCase();
    return normalized || undefined;
}

export function getComponentSocket(component: ComponentLike | null | undefined): string | undefined {
    return normalizeCompatibilityValue(component?.socket)
        ?? normalizeCompatibilityValue(component?.specs?.socket);
}

export function getComponentMemoryType(component: ComponentLike | null | undefined): string | undefined {
    return normalizeCompatibilityValue(component?.specs?.memoryType);
}

export function getComponentFormFactor(component: ComponentLike | null | undefined): string | undefined {
    return normalizeCompatibilityValue(component?.specs?.formFactor);
}

export function buildCompatibilityCacheKey(type: string, motherboard: ComponentLike) {
    return {
        type: type.trim(),
        motherboardSocket: getComponentSocket(motherboard) ?? null,
        memoryType: getComponentMemoryType(motherboard) ?? null,
        formFactor: getComponentFormFactor(motherboard) ?? null,
        sata: motherboard.specs?.sataPorts ?? motherboard.specs?.SATAIII ?? null,
        nvme: motherboard.specs?.nvmeSlots ?? motherboard.specs?.['M.2Slots'] ?? null,
    };
}
