import type { ComponentRecord } from './componentRecord';

type ComponentLike = {
    socket?: unknown;
    specs?: Record<string, any> | null;
};

export function normalizeCompatibilityValue(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined;

    const normalized = value.trim().toLowerCase();
    return normalized || undefined;
}

export function getWattage(component: ComponentLike | null | undefined): number | undefined {
    return getSpecNumber(component, 'wattage');
}

// Component power draw in watts. The Chapter 4 model stores tdpWatts (a
// number); legacy records may still carry powerDraw (number) or tdp (loose
// string, parsed inconsistently with parseInt by the legacy checkers). The
// parsing is confined here so rules never touch raw strings.
export function getPowerDrawWatts(component: ComponentLike | null | undefined): number | undefined {
    const watts = getSpecNumber(component, 'tdpWatts')
        ?? getSpecNumber(component, 'powerDraw');
    if (watts !== undefined) return watts;

    const legacy = component?.specs?.tdp;
    if (typeof legacy === 'number' && Number.isFinite(legacy)) return legacy;
    if (typeof legacy === 'string') {
        const match = /^(\d+(?:\.\d+)?)\s*(?:w|watts?)?$/i.exec(legacy.trim());
        const parsed = match ? Number(match[1]) : NaN;
        return Number.isFinite(parsed) ? parsed : undefined;
    }
    return undefined;
}

export function getSocketSupport(component: ComponentLike | null | undefined): string[] | undefined {
    const support = component?.specs?.socketSupport;
    if (!Array.isArray(support)) return undefined;
    const sockets = support
        .map(socket => normalizeCompatibilityValue(socket))
        .filter((socket): socket is string => Boolean(socket));
    return sockets.length > 0 ? sockets : undefined;
}

export function getConnectors(
    component: ComponentLike | null | undefined,
    key: string,
): string[] | undefined {
    const connectors = component?.specs?.[key];
    if (!Array.isArray(connectors)) return undefined;
    const normalized = connectors.map(value => {
        const connector = normalizeCompatibilityValue(value);
        const compact = connector?.replace(/[\s-]+/g, '');
        switch (compact) {
            case '6pin': case '6pinpcie': case 'pcie6pin': return 'pcie-6-pin';
            case '8pin': case '8pinpcie': case 'pcie8pin': return 'pcie-8-pin';
            case '6+2pin': case '6+2pinpcie': case 'pcie6+2pin': return 'pcie-6+2-pin';
            case '12vhpwr': return '12vhpwr';
            case '12v2x6': return '12v-2x6';
            default: return connector;
        }
    });
    return normalized.every((connector): connector is string => connector !== undefined)
        ? normalized
        : undefined;
}

export function getComponentSocket(component: ComponentLike | null | undefined): string | undefined {
    return normalizeCompatibilityValue(component?.socket)
        ?? normalizeCompatibilityValue(component?.specs?.socket);
}

export function getComponentMemoryType(component: ComponentLike | null | undefined): string | undefined {
    return normalizeCompatibilityValue(component?.specs?.memoryType);
}

export function getSpecNumber(component: ComponentLike | null | undefined, key: string): number | undefined {
    const value = component?.specs?.[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function getComponentFormFactor(component: ComponentLike | null | undefined): string | undefined {
    return normalizeCompatibilityValue(component?.specs?.formFactor);
}

// Keep old cached decisions from matching after a compatibility rule change.
export function buildCompatibilityCacheKey(type: string, components: ComponentRecord[]) {
    return {
        engineVersion: 2,
        type,
        build: JSON.stringify(components.map(({ type, modelName, socket, specs }) =>
            ({ type, modelName, socket, specs })
        )),
    };
}
