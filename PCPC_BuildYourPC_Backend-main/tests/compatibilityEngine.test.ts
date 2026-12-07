import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkBuild, listCompatible } from '../src/domain/compatibility/engine';
import { ComponentRecord } from '../src/domain/compatibility/componentRecord';
import { CheckResult } from '../src/domain/compatibility/results';

function cpu(modelName: string, socket?: string): ComponentRecord {
    return {
        type: 'CPU',
        modelName,
        price: 0,
        specs: socket === undefined ? {} : { socket },
    };
}

function motherboard(modelName: string, socket?: string): ComponentRecord {
    return {
        type: 'Motherboard',
        modelName,
        price: 0,
        specs: socket === undefined ? {} : { socket },
    };
}

function ram(modelName: string, specs: Record<string, any>): ComponentRecord {
    return { type: 'RAM', modelName, price: 0, specs };
}

function gpu(modelName: string, specs: Record<string, any>): ComponentRecord {
    return { type: 'GPU', modelName, price: 0, specs };
}

function storage(modelName: string, storageInterface?: string): ComponentRecord {
    return {
        type: 'Storage',
        modelName,
        price: 0,
        specs: storageInterface === undefined ? {} : { interface: storageInterface },
    };
}

function pcCase(modelName: string, specs: Record<string, any>): ComponentRecord {
    return { type: 'PC Case', modelName, price: 0, specs };
}

function psu(modelName: string, specs: Record<string, any>): ComponentRecord {
    return { type: 'PSU', modelName, price: 0, specs };
}

function cooler(modelName: string, specs: Record<string, any>): ComponentRecord {
    return { type: 'CPU Cooler', modelName, price: 0, specs };
}

function fullMotherboard(): ComponentRecord {
    return {
        type: 'Motherboard',
        modelName: 'Board X870',
        price: 0,
        specs: {
            socket: 'AM5',
            biosSupportedCpuModels: ['Ryzen 7 9700X'],
            formFactor: 'ATX',
            memoryType: 'DDR5',
            memoryModuleFormat: 'DIMM',
            m2Slots: [{ protocols: ['NVMe'], lengthsMm: [80] }],
            memorySlots: 4,
            maxMemoryGb: 192,
            sataPorts: 4,
            nvmeSlots: 3,
        },
    };
}

function fullBuild(): ComponentRecord[] {
    return [
        { ...cpu('Ryzen 7 9700X', 'AM5'), specs: { socket: 'AM5', tdpWatts: 105 } },
        fullMotherboard(),
        ram('Kit A', { memoryType: 'DDR5', capacityGb: 16, moduleCount: 2, moduleFormat: 'DIMM', heightMm: 32 }),
        gpu('Radeon RX 9070 XT', { lengthMm: 320, tdpWatts: 304, heightMm: 140, powerConnectors: ['8-pin'] }),
        psu('PSU 850W', { wattage: 850, lengthMm: 160, formFactor: 'ATX', connectors: ['8-pin'] }),
        pcCase('Tower A', { formFactor: 'ATX', maxGpuLengthMm: 400, maxGpuHeightMm: 160, maxCpuCoolerHeightMm: 170, maxPsuLengthMm: 200, psuFormFactors: ['ATX'] }),
        cooler('Tower Cooler', { socketSupport: ['AM5', 'LGA1851'], coolerHeightMm: 158, maxRamHeightMm: 40 }),
        { ...storage('SSD A', 'NVMe'), specs: { interface: 'NVMe', lengthMm: 80 } },
    ];
}

function resultFor(report: { results: CheckResult[] }, rule: string) {
    return report.results.filter(result => result.rule === rule);
}

describe('compatibility engine', () => {
    it('reports compatible when the sockets match regardless of casing', () => {
        const report = checkBuild([cpu('Ryzen 7 9700X', 'AM5'), motherboard('Board X', 'am5')]);

        assert.equal(report.overall, 'compatible');
        assert.equal(report.results.length, 1);
        assert.equal(report.results[0].rule, 'cpu-socket');
        assert.equal(report.results[0].blocking, false);
        assert.deepEqual(report.results[0].involved, ['Ryzen 7 9700X', 'Board X']);
        assert.match(report.results[0].explanation, /Ryzen 7 9700X/);
    });

    it('reports incompatible on a socket mismatch', () => {
        const report = checkBuild([cpu('Core i5-14600K', 'LGA1700'), motherboard('Board Z690', 'AM5')]);

        assert.equal(report.overall, 'incompatible');
        assert.equal(report.results[0].status, 'incompatible');
        assert.match(report.results[0].explanation, /lga1700/i);
        assert.match(report.results[0].explanation, /am5/i);
    });

    it('reports a blocking unknown when the CPU socket is missing', () => {
        const report = checkBuild([cpu('Mystery CPU'), motherboard('Board X', 'AM5')]);

        assert.equal(report.overall, 'unknown');
        assert.equal(report.results[0].status, 'unknown');
        assert.equal(report.results[0].blocking, true);
        assert.match(report.results[0].explanation, /Mystery CPU/);
    });

    it('reports a blocking unknown when the motherboard socket is missing', () => {
        const report = checkBuild([cpu('Ryzen 7 9700X', 'AM5'), motherboard('Board X')]);

        assert.equal(report.overall, 'unknown');
        assert.equal(report.results[0].status, 'unknown');
        assert.equal(report.results[0].blocking, true);
        assert.match(report.results[0].explanation, /Board X/);
    });

    it('skips the rule without crashing when no CPU is present', () => {
        const report = checkBuild([motherboard('Board X', 'AM5')]);

        assert.equal(report.overall, 'compatible');
        assert.deepEqual(report.results, []);
    });

    it('skips the rule without crashing when no motherboard is present', () => {
        const report = checkBuild([cpu('Ryzen 7 9700X', 'AM5')]);

        assert.equal(report.overall, 'compatible');
        assert.deepEqual(report.results, []);
    });

    it('aggregates the worst result across rules', () => {
        const report = checkBuild([
            cpu('Core i5-14600K', 'LGA1700'),
            motherboard('Board Z690', 'AM5'),
            { type: 'RAM', modelName: 'Stick A', price: 0, specs: {} },
        ]);

        assert.equal(report.overall, 'incompatible');
        assert.equal(resultFor(report, 'cpu-socket').length, 1);
        assert.equal(resultFor(report, 'ram-memory-type').length, 1);
        assert.ok(resultFor(report, 'ram-capacity').every(r => r.status === 'unknown'));
    });

    it('runs every registered rule family on a mixed build', () => {
        const report = checkBuild([
            cpu('Ryzen 7 9700X', 'AM5'),
            {
                ...motherboard('Board X', 'AM5'),
                specs: {
                    socket: 'AM5',
                    biosSupportedCpuModels: ['Ryzen 7 9700X'],
                    formFactor: 'ATX',
                    memoryType: 'DDR5', memoryModuleFormat: 'DIMM',
                    memorySlots: 4,
                    maxMemoryGb: 128,
                    nvmeSlots: 2, m2Slots: [{ protocols: ['NVMe'], lengthsMm: [80] }],
                    sataPorts: 4,
                },
            },
            ram('Kit A', { memoryType: 'DDR5', capacityGb: 16, moduleCount: 2, moduleFormat: 'DIMM' }),
            pcCase('Tower A', { formFactor: 'ATX', maxGpuLengthMm: 330 }),
            { ...storage('SSD A', 'NVMe'), specs: { interface: 'NVMe', lengthMm: 80 } },
        ]);

        assert.equal(report.overall, 'compatible');
        assert.ok(resultFor(report, 'ram-memory-type').every(r => r.status === 'compatible'));
        assert.ok(resultFor(report, 'ram-capacity').every(r => r.status === 'compatible'));
        assert.ok(resultFor(report, 'ram-module-count').every(r => r.status === 'compatible'));
        assert.ok(resultFor(report, 'case-form-factor').every(r => r.status === 'compatible'));
        assert.ok(resultFor(report, 'storage-m2-fit').every(r => r.status === 'compatible'));
    });
});

describe('compatibility engine memory rule', () => {
    const ddr5Board = () => ({ ...motherboard('Board X', 'AM5'), specs: { socket: 'AM5', memoryType: 'DDR5' } });

    it('rejects a wrong DDR generation', () => {
        const report = checkBuild([
            ddr5Board(),
            ram('Old Kit', { memoryType: 'DDR3', capacityGb: 8, moduleCount: 1 }),
        ]);

        const memoryType = resultFor(report, 'ram-memory-type');
        assert.equal(report.overall, 'incompatible');
        assert.equal(memoryType.length, 1);
        assert.equal(memoryType[0].status, 'incompatible');
        assert.match(memoryType[0].explanation, /ddr3/i);
        assert.match(memoryType[0].explanation, /ddr5/i);
    });

    it('rejects a total capacity above the motherboard maximum', () => {
        const board = {
            ...ddr5Board(),
            specs: { memoryType: 'DDR5', memorySlots: 4, maxMemoryGb: 64 },
        };
        const report = checkBuild([
            board,
            ram('Big Kit', { memoryType: 'DDR5', capacityGb: 128, moduleCount: 4 }),
        ]);

        const capacity = resultFor(report, 'ram-capacity');
        assert.equal(capacity[0].status, 'incompatible');
        assert.match(capacity[0].explanation, /128 GB/);
        assert.match(capacity[0].explanation, /64 GB/);
    });

    it('rejects a module count above the available slots', () => {
        const board = {
            ...ddr5Board(),
            specs: { memoryType: 'DDR5', memorySlots: 2, maxMemoryGb: 64 },
        };
        const report = checkBuild([
            board,
            ram('Kit A', { memoryType: 'DDR5', capacityGb: 16, moduleCount: 4 }),
        ]);

        const moduleCount = resultFor(report, 'ram-module-count');
        assert.equal(moduleCount[0].status, 'incompatible');
        assert.match(moduleCount[0].explanation, /4 modules/);
        assert.match(moduleCount[0].explanation, /2 slots/);
    });

    it('reports a blocking unknown when the slot count is missing', () => {
        const report = checkBuild([
            ddr5Board(),
            ram('Kit A', { memoryType: 'DDR5', capacityGb: 16, moduleCount: 2 }),
        ]);

        const moduleCount = resultFor(report, 'ram-module-count');
        assert.equal(moduleCount[0].status, 'unknown');
        assert.equal(moduleCount[0].blocking, true);
    });

    it('reports a blocking unknown when the RAM memory type is missing', () => {
        const report = checkBuild([ddr5Board(), ram('Mystery Kit', { capacityGb: 16, moduleCount: 2 })]);

        const memoryType = resultFor(report, 'ram-memory-type');
        assert.equal(memoryType[0].status, 'unknown');
        assert.equal(memoryType[0].blocking, true);
        assert.match(memoryType[0].explanation, /Mystery Kit/);
    });

    it('checks kit capacity independently when module count is missing', () => {
        const board = {
            ...ddr5Board(),
            specs: { memoryType: 'DDR5', memorySlots: 4, maxMemoryGb: 64 },
        };
        const report = checkBuild([
            board,
            ram('Kit A', { memoryType: 'DDR5', capacityGb: 16 }),
        ]);

        const capacity = resultFor(report, 'ram-capacity');
        assert.equal(capacity[0].status, 'compatible');
        assert.equal(resultFor(report, 'ram-module-count')[0].status, 'unknown');
    });

    it('ignores the rule when no RAM or no motherboard is present', () => {
        assert.deepEqual(checkBuild([ram('Kit A', { memoryType: 'DDR5' })]).results, []);
        assert.deepEqual(checkBuild([ddr5Board()]).results, []);
    });
});

describe('compatibility engine case fit rule', () => {
    it('fits a smaller motherboard into a larger case', () => {
        const report = checkBuild([
            { ...motherboard('mATX Board', 'AM5'), specs: { socket: 'AM5', formFactor: 'mATX' } },
            pcCase('Big Tower', { formFactor: 'ATX', maxGpuLengthMm: 330 }),
        ]);

        const formFactor = resultFor(report, 'case-form-factor');
        assert.equal(formFactor[0].status, 'compatible');
    });

    it('rejects a motherboard larger than the case', () => {
        const report = checkBuild([
            { ...motherboard('ATX Board', 'AM5'), specs: { socket: 'AM5', formFactor: 'ATX' } },
            pcCase('Slim Case', { formFactor: 'mITX', maxGpuLengthMm: 200 }),
        ]);

        const formFactor = resultFor(report, 'case-form-factor');
        assert.equal(report.overall, 'incompatible');
        assert.equal(formFactor[0].status, 'incompatible');
        assert.match(formFactor[0].explanation, /ATX Board/);
        assert.match(formFactor[0].explanation, /mitx/i);
    });

    it('rejects a GPU longer than the case clearance', () => {
        const report = checkBuild([
            pcCase('Slim Case', { formFactor: 'ATX', maxGpuLengthMm: 280 }),
            gpu('Long GPU', { lengthMm: 336 }),
        ]);

        const gpuLength = resultFor(report, 'gpu-case-length');
        assert.equal(report.overall, 'incompatible');
        assert.equal(gpuLength[0].status, 'incompatible');
        assert.match(gpuLength[0].explanation, /336 mm/);
        assert.match(gpuLength[0].explanation, /280 mm/);
    });

    it('reports a blocking unknown when the GPU length is missing', () => {
        const report = checkBuild([
            pcCase('Tower A', { formFactor: 'ATX', maxGpuLengthMm: 330 }),
            gpu('Mystery GPU', {}),
        ]);

        const gpuLength = resultFor(report, 'gpu-case-length');
        assert.equal(gpuLength[0].status, 'unknown');
        assert.equal(gpuLength[0].blocking, true);
        assert.match(gpuLength[0].explanation, /Mystery GPU/);
    });

    it('reports a blocking unknown when the case form factor is missing', () => {
        const report = checkBuild([
            { ...motherboard('ATX Board', 'AM5'), specs: { socket: 'AM5', formFactor: 'ATX' } },
            pcCase('Mystery Case', {}),
        ]);

        const formFactor = resultFor(report, 'case-form-factor');
        assert.equal(formFactor[0].status, 'unknown');
        assert.equal(formFactor[0].blocking, true);
    });

    it('skips the rule when no case is present', () => {
        assert.deepEqual(checkBuild([
            motherboard('ATX Board', 'AM5'),
            gpu('Some GPU', { lengthMm: 280 }),
        ]).results, []);
    });
});

describe('compatibility engine storage rule', () => {
    const board = (specs: Record<string, any>) => ({ ...motherboard('Board X', 'AM5'), specs });

    it('counts multiple NVMe drives against the available slots', () => {
        const report = checkBuild([
            board({ sataPorts: 4, nvmeSlots: 1 }),
            storage('NVMe A', 'NVMe'),
            storage('NVMe B', 'PCIe NVMe'),
        ]);

        const ports = resultFor(report, 'storage-ports');
        assert.equal(report.overall, 'incompatible');
        assert.equal(ports[0].status, 'incompatible');
        assert.match(ports[0].explanation, /2 NVMe drive/);
        assert.match(ports[0].explanation, /1 M\.2 slots/);
    });

    it('counts SATA drives against the available ports', () => {
        const report = checkBuild([
            board({ sataPorts: 1, nvmeSlots: 1 }),
            storage('HDD A', 'SATA'),
            storage('SSD A', 'SATA III'),
        ]);

        const ports = resultFor(report, 'storage-ports');
        assert.equal(ports[0].status, 'incompatible');
        assert.match(ports[0].explanation, /2 SATA drive/);
    });

    it('accepts drives within the port and slot counts', () => {
        const report = checkBuild([
            board({ sataPorts: 2, nvmeSlots: 1 }),
            storage('HDD A', 'SATA'),
            storage('NVMe A', 'NVMe'),
        ]);

        assert.equal(resultFor(report, 'storage-m2-fit')[0].status, 'unknown');
        assert.ok(resultFor(report, 'storage-ports').every(r => r.status === 'compatible'));
    });

    it('reports a blocking unknown when the slot count is missing', () => {
        const report = checkBuild([board({ sataPorts: 4 }), storage('NVMe A', 'NVMe')]);

        const ports = resultFor(report, 'storage-ports');
        assert.equal(ports[0].status, 'unknown');
        assert.equal(ports[0].blocking, true);
        assert.match(ports[0].explanation, /NVMe A/);
    });

    it('reports a blocking unknown for an unrecognized drive interface', () => {
        const report = checkBuild([board({ sataPorts: 4, nvmeSlots: 1 }), storage('Odd Drive', 'U.2')]);

        const interfaces = resultFor(report, 'storage-interface');
        assert.equal(report.overall, 'unknown');
        assert.equal(interfaces[0].status, 'unknown');
        assert.equal(interfaces[0].blocking, true);
        assert.match(interfaces[0].explanation, /Odd Drive/);
    });

    it('reports a blocking unknown when the drive interface is missing', () => {
        const report = checkBuild([board({ sataPorts: 4, nvmeSlots: 1 }), storage('Mystery Drive')]);

        const interfaces = resultFor(report, 'storage-interface');
        assert.equal(interfaces[0].status, 'unknown');
        assert.equal(interfaces[0].blocking, true);
    });

    it('ignores the rule when no storage or no motherboard is present', () => {
        assert.deepEqual(checkBuild([storage('SSD A', 'SATA')]).results, []);
        assert.deepEqual(checkBuild([board({ sataPorts: 2 })]).results, []);
    });
});

describe('compatibility engine candidate filtering', () => {
    const ddr5Board = () => ({
        ...motherboard('Board X', 'AM5'),
        specs: { socket: 'AM5', memoryType: 'DDR5', memorySlots: 4, maxMemoryGb: 128 },
    });

    it('filters RAM candidates by the build motherboard', () => {
        const ddr5 = ram('DDR5 Kit', { memoryType: 'DDR5', capacityGb: 16, moduleCount: 2 });
        const ddr3 = ram('DDR3 Kit', { memoryType: 'DDR3', capacityGb: 8, moduleCount: 1 });
        const oversized = ram('Huge Kit', { memoryType: 'DDR5', capacityGb: 128, moduleCount: 8 });
        const result = listCompatible('RAM', [ddr5Board()], [ddr5, ddr3, oversized]);

        assert.deepEqual(result, [ddr5]);
    });

    it('filters storage candidates by remaining ports and slots', () => {
        const board = {
            ...motherboard('Board X', 'AM5'),
            specs: { sataPorts: 1, nvmeSlots: 0 },
        };
        const sata = storage('SATA SSD', 'SATA');
        const nvme = storage('NVMe SSD', 'NVMe');
        const result = listCompatible('Storage', [board, storage('SATA HDD', 'SATA')], [sata, nvme]);

        assert.deepEqual(result, []);
    });

    it('filters case candidates by form factor and GPU length', () => {
        const atxCase = pcCase('Big Tower', { formFactor: 'ATX', maxGpuLengthMm: 400 });
        const smallCase = pcCase('Slim Case', { formFactor: 'mITX', maxGpuLengthMm: 400 });
        const shortClearance = pcCase('Short Case', { formFactor: 'ATX', maxGpuLengthMm: 200 });
        const result = listCompatible(
            'PC Case',
            [{ ...motherboard('ATX Board', 'AM5'), specs: { socket: 'AM5', formFactor: 'ATX' } }, gpu('Long GPU', { lengthMm: 336 })],
            [atxCase, smallCase, shortClearance],
        );

        assert.deepEqual(result, [atxCase]);
    });

    it('throws for categories whose rules are not migrated yet', () => {
        assert.throws(() => listCompatible('Case Fan', [], []), /not implemented yet for category 'Case Fan'/);
    });
});

describe('compatibility engine PSU rule', () => {
    const poweredCpu = () => ({ ...cpu('Ryzen 7 9700X', 'AM5'), specs: { socket: 'AM5', tdpWatts: 105 } });
    const poweredGpu = () => gpu('Radeon RX 9070 XT', { lengthMm: 320, tdpWatts: 304 });

    it('rejects a PSU without enough wattage headroom', () => {
        const report = checkBuild([
            poweredCpu(),
            poweredGpu(),
            psu('PSU 300W', { wattage: 300 }),
        ]);

        const wattage = resultFor(report, 'psu-wattage');
        assert.equal(report.overall, 'incompatible');
        assert.equal(wattage[0].status, 'incompatible');
        assert.match(wattage[0].explanation, /300 W/);
        assert.match(wattage[0].explanation, /532 W/);
    });

    it('reports a blocking unknown when the PSU wattage is missing', () => {
        const report = checkBuild([poweredCpu(), poweredGpu(), psu('Mystery PSU', {})]);

        const wattage = resultFor(report, 'psu-wattage');
        assert.equal(wattage[0].status, 'unknown');
        assert.equal(wattage[0].blocking, true);
    });

    it('reports a blocking unknown when a component draw is missing', () => {
        const report = checkBuild([
            poweredCpu(),
            gpu('Mystery GPU', { lengthMm: 320 }),
            psu('PSU 850W', { wattage: 850 }),
        ]);

        const wattage = resultFor(report, 'psu-wattage');
        assert.equal(wattage[0].status, 'unknown');
        assert.equal(wattage[0].blocking, true);
        assert.match(wattage[0].explanation, /Mystery GPU/);
    });

    it('reads legacy loose-string draw values through the normalized accessor', () => {
        const legacyGpu = { ...gpu('Legacy GPU', {}), specs: { lengthMm: 320, tdp: '220W' } };
        const report = checkBuild([
            poweredCpu(),
            legacyGpu,
            psu('PSU 850W', { wattage: 850 }),
        ]);

        const wattage = resultFor(report, 'psu-wattage');
        assert.equal(wattage[0].status, 'compatible');
    });

    it('checks connector requirements where both sides specify them', () => {
        const report = checkBuild([
            poweredCpu(),
            { ...poweredGpu(), specs: { lengthMm: 320, tdpWatts: 304, powerConnectors: ['12VHPWR'] } },
            { ...psu('PSU 850W', { wattage: 850 }), specs: { wattage: 850, connectors: ['8-pin PCIe'] } },
        ]);

        const connectors = resultFor(report, 'psu-connectors');
        assert.equal(report.overall, 'incompatible');
        assert.equal(connectors[0].status, 'incompatible');
        assert.match(connectors[0].explanation, /12vh?pwr/i);
    });

    it('reports a blocking unknown when both connector inventories are absent', () => {
        const report = checkBuild([poweredCpu(), poweredGpu(), psu('PSU 850W', { wattage: 850 })]);

        assert.equal(resultFor(report, 'psu-connectors')[0].status, 'unknown');
        assert.equal(resultFor(report, 'psu-connectors')[0].blocking, true);
        assert.ok(resultFor(report, 'psu-wattage').every(r => r.status === 'compatible'));
    });

    it('ignores the rule when no PSU is present', () => {
        assert.deepEqual(checkBuild([poweredCpu(), poweredGpu()]).results, []);
    });
});

describe('compatibility engine cooler rule', () => {
    const am5Cpu = () => cpu('Ryzen 7 9700X', 'AM5');
    const bigCase = () => pcCase('Tower A', { formFactor: 'ATX', maxCpuCoolerHeightMm: 170 });

    it('rejects a cooler taller than the case clearance', () => {
        const report = checkBuild([
            am5Cpu(),
            bigCase(),
            cooler('Big Tower Cooler', { socketSupport: ['AM5'], coolerHeightMm: 185 }),
        ]);

        const height = resultFor(report, 'cooler-height');
        assert.equal(report.overall, 'incompatible');
        assert.equal(height[0].status, 'incompatible');
        assert.match(height[0].explanation, /185 mm/);
        assert.match(height[0].explanation, /170 mm/);
    });

    it('rejects a cooler without socket support for the CPU', () => {
        const report = checkBuild([
            am5Cpu(),
            cooler('Intel-Only Cooler', { socketSupport: ['LGA1700'], coolerHeightMm: 158 }),
        ]);

        const socket = resultFor(report, 'cooler-socket');
        assert.equal(report.overall, 'incompatible');
        assert.equal(socket[0].status, 'incompatible');
        assert.match(socket[0].explanation, /lga1700/i);
        assert.match(socket[0].explanation, /am5/i);
    });

    it('reports a blocking unknown when the cooler height is missing', () => {
        const report = checkBuild([
            am5Cpu(),
            bigCase(),
            cooler('Mystery Cooler', { socketSupport: ['AM5'] }),
        ]);

        const height = resultFor(report, 'cooler-height');
        assert.equal(height[0].status, 'unknown');
        assert.equal(height[0].blocking, true);
    });

    it('reports a blocking unknown when the cooler socket support is missing', () => {
        const report = checkBuild([
            am5Cpu(),
            cooler('Mystery Cooler', { coolerHeightMm: 158 }),
        ]);

        const socket = resultFor(report, 'cooler-socket');
        assert.equal(socket[0].status, 'unknown');
        assert.equal(socket[0].blocking, true);
    });

    it('accepts a supported cooler that fits the case', () => {
        const report = checkBuild([
            am5Cpu(),
            bigCase(),
            cooler('Tower Cooler', { socketSupport: ['AM5', 'LGA1851'], coolerHeightMm: 158 }),
        ]);

        assert.equal(report.overall, 'compatible');
        assert.ok(resultFor(report, 'cooler-socket').every(r => r.status === 'compatible'));
        assert.ok(resultFor(report, 'cooler-height').every(r => r.status === 'compatible'));
    });

    it('ignores the rule when no cooler is present', () => {
        assert.deepEqual(checkBuild([am5Cpu(), bigCase()]).results, []);
    });
});

describe('compatibility engine full build', () => {
    it('reports a fully compatible realistic build across all seven rule families', () => {
        const report = checkBuild(fullBuild());

        assert.equal(report.overall, 'compatible');
        const expectedRules = [
            'cpu-socket',
            'ram-memory-type',
            'ram-capacity',
            'ram-module-count',
            'case-form-factor',
            'gpu-case-length',
            'storage-m2-fit',
            'gpu-case-height',
            'ram-module-format',
            'psu-case-length',
            'psu-case-form-factor',
            'psu-connectors',
            'psu-wattage',
            'cooler-socket',
            'cooler-height',
        ];
        for (const rule of expectedRules) {
            assert.ok(resultFor(report, rule).length > 0, `expected a result for ${rule}`);
            assert.ok(
                resultFor(report, rule).every(result => result.status === 'compatible'),
                `expected ${rule} to be compatible`,
            );
        }
    });

    it('aggregates an incompatible full build to a single overall verdict', () => {
        const build = fullBuild();
        build[4].specs.wattage = 300;
        const report = checkBuild(build);

        assert.equal(report.overall, 'incompatible');
        assert.ok(resultFor(report, 'psu-wattage')[0].status === 'incompatible');
        assert.ok(
            report.results.filter(result => result.status === 'incompatible').length === 1,
        );
    });
});

describe('compatibility engine PSU and cooler filtering', () => {
    const poweredCpu = () => ({ ...cpu('Ryzen 7 9700X', 'AM5'), specs: { socket: 'AM5', tdpWatts: 105 } });
    const poweredGpu = () => gpu('Radeon RX 9070 XT', { lengthMm: 320, tdpWatts: 304 });

    it('filters PSU candidates by required headroom, keeping unknown-wattage candidates for the acceptance gate', () => {
        const small = psu('PSU 300W', { wattage: 300 });
        const adequate = psu('PSU 850W', { wattage: 850 });
        const unknown = psu('Mystery PSU', {});
        const result = listCompatible('PSU', [poweredCpu(), poweredGpu()], [small, adequate, unknown]);

        assert.deepEqual(result, [adequate, unknown]);
    });

    it('filters CPU candidates by the build motherboard socket', () => {
        const fits = cpu('Ryzen 7 9700X', 'AM5');
        const mismatched = cpu('Core i5-14600K', 'LGA1700');
        const unknownSocket = cpu('Mystery CPU');
        const result = listCompatible('CPU', [fullMotherboard()], [fits, mismatched, unknownSocket]);

        assert.deepEqual(result, [fits, unknownSocket]);
    });

    it('filters RAM candidates by memory type case-insensitively', () => {
        const compatible = ram('DDR5 Kit', { memoryType: 'ddr5', capacityGb: 16, moduleCount: 2 });
        const incompatible = ram('DDR4 Kit', { memoryType: 'DDR4', capacityGb: 8, moduleCount: 1 });
        const result = listCompatible('RAM', [fullMotherboard()], [compatible, incompatible]);

        assert.deepEqual(result, [compatible]);
    });

    it('filters cooler candidates by socket support and height', () => {
        const build = [
            poweredCpu(),
            pcCase('Tower A', { formFactor: 'ATX', maxCpuCoolerHeightMm: 170 }),
        ];
        const fits = cooler('Tower Cooler', { socketSupport: ['AM5'], coolerHeightMm: 158 });
        const wrongSocket = cooler('Intel-Only Cooler', { socketSupport: ['LGA1700'], coolerHeightMm: 158 });
        const tooTall = cooler('Big Tower Cooler', { socketSupport: ['AM5'], coolerHeightMm: 185 });
        const result = listCompatible('CPU Cooler', build, [fits, wrongSocket, tooTall]);

        assert.deepEqual(result, [fits]);
    });
});

describe('Chapter 6 review regressions', () => {
    it('keeps BIOS metadata outside automatic and manual socket checks', () => {
        const report = checkBuild([cpu('Ryzen 5 9600X', 'AM5'), fullMotherboard()]);

        assert.equal(resultFor(report, 'cpu-socket')[0].status, 'compatible');
        assert.deepEqual(resultFor(report, 'cpu-bios'), []);
        assert.equal(report.overall, 'compatible');
    });

    it('keeps cooler RAM clearance outside compatibility checks', () => {
        const report = checkBuild([
            cooler('Tower Cooler', { maxRamHeightMm: 30 }),
            ram('Tall kit', { heightMm: 55 }),
        ]);

        assert.deepEqual(resultFor(report, 'cooler-ram-clearance'), []);
    });

    it('counts an imported 2 x 16 GB kit as 32 GB', () => {
        const board = fullMotherboard();
        board.specs.maxMemoryGb = 32;
        const report = checkBuild([board, ram('32 GB kit', {
            memoryType: 'DDR5', capacityGb: 32, moduleCount: 2,
        })]);

        assert.equal(resultFor(report, 'ram-capacity')[0].status, 'compatible');
        assert.match(resultFor(report, 'ram-capacity')[0].explanation, /totals 32 GB/);
    });

    it('requires M.2 SATA slot protocol data even when cable ports are available', () => {
        const drive = storage('M.2 SATA SSD', 'SATA');
        drive.specs.formFactor = 'M.2 2280';
        const report = checkBuild([fullMotherboard(), drive]);

        assert.equal(resultFor(report, 'storage-m2-fit')[0].status, 'unknown');
        assert.equal(resultFor(report, 'storage-m2-fit')[0].blocking, true);
        assert.equal(resultFor(report, 'storage-ports').length, 0);
    });

    it('requires a separate PSU connector for each GPU plug', () => {
        const report = checkBuild([
            gpu('GPU', { tdpWatts: 300, powerConnectors: ['8-pin', '8-pin'] }),
            psu('PSU', { wattage: 850, connectors: ['8-pin'] }),
        ]);

        assert.equal(resultFor(report, 'psu-connectors')[0].status, 'incompatible');
    });
});

it('assigns SATA and NVMe drives to distinct slots with the right lengths', () => {
    const board = fullMotherboard();
    board.specs.m2Slots = [
        { protocols: ['SATA', 'NVMe'], lengthsMm: [80] },
        { protocols: ['NVMe'], lengthsMm: [80] },
    ];
    const nvme = { ...storage('NVMe drive', 'NVMe'), specs: { interface: 'NVMe', lengthMm: 80 } };
    const sata = { ...storage('SATA drive', 'SATA'), specs: { interface: 'SATA', formFactor: 'M.2', lengthMm: 80 } };

    assert.equal(resultFor(checkBuild([board, nvme, sata]), 'storage-m2-fit')[0].status, 'compatible');
    sata.specs.lengthMm = 110;
    assert.equal(resultFor(checkBuild([board, nvme, sata]), 'storage-m2-fit')[0].status, 'incompatible');
});
