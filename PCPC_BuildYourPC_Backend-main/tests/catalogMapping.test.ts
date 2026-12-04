import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    mapIcecatProduct,
    icecatCategoryMismatch,
    IcecatFeature,
    IcecatGeneralInfo,
} from '../src/domain/catalog/icecatMapping';
import { parseEvomagPage } from '../src/integrations/evomag/evomagParser';

function feature(name: string, value: string, presentationValue = value): IcecatFeature {
    return { name, value, presentationValue };
}

const AMD_CPU_INFO: IcecatGeneralInfo = {
    Brand: 'AMD',
    ProductName: 'Ryzen 5 7600',
    BrandPartCode: '100-100000923',
    GTIN: ['0730143334426'],
    Category: { Name: { Value: 'Processors' } },
};

describe('mapIcecatProduct', () => {
    it('maps CPU features into unit-explicit spec fields', () => {
        const mapped = mapIcecatProduct(AMD_CPU_INFO, [
            feature('Processor socket', 'Socket AM5'),
            feature('Processor cores', '6'),
            feature('Processor threads', '12'),
            feature('Processor base frequency', '3.8 GHz'),
            feature('Thermal Design Power (TDP)', '65 W'),
        ], 'CPU');

        assert.equal(mapped.type, 'CPU');
        assert.equal(mapped.specs.socket, 'AM5');
        assert.equal(mapped.specs.cores, 6);
        assert.equal(mapped.specs.threads, 12);
        assert.equal(mapped.specs.baseClockMhz, 3800);
        assert.equal(mapped.specs.tdpWatts, 65);
        assert.equal(mapped.mpn, '100-100000923');
    });

    it('keeps unknown fields unknown and does not fabricate values', () => {
        const mapped = mapIcecatProduct(AMD_CPU_INFO, [], 'CPU');
        assert.deepEqual(mapped.specs, {});
        assert.equal(mapped.unmappedFeatureCount, 0);
    });

    it('counts unmapped features without failing the product', () => {
        const mapped = mapIcecatProduct(AMD_CPU_INFO, [
            feature('Some marketing feature', 'yes'),
            feature('Processor cores', '6'),
        ], 'CPU');
        assert.equal(mapped.specs.cores, 6);
        assert.equal(mapped.unmappedFeatureCount, 1);
    });

    it('maps RAM layout into moduleCount and stores the transfer rate as MT/s', () => {
        const mapped = mapIcecatProduct(
            { Brand: 'Corsair', ProductName: 'Vengeance LPX', BrandPartCode: 'CMK16GX4M2E3200C16' },
            [
                feature('Internal memory type', 'DDR4-SDRAM'),
                feature('Internal memory', '16 GB'),
                feature('Memory layout (modules x size)', '2 x 8 GB'),
                feature('Memory clock speed', '3200 MT/s'),
            ],
            'RAM'
        );
        assert.equal(mapped.specs.memoryType, 'DDR4');
        assert.equal(mapped.specs.capacityGb, 16);
        assert.equal(mapped.specs.moduleCount, 2);
        assert.equal(mapped.specs.transferRateMtS, 3200);
    });

    it('maps motherboard x16 slots into gpuSlots', () => {
        const mapped = mapIcecatProduct(
            { Brand: 'ASUS', ProductName: 'TUF GAMING B650-PLUS WIFI', BrandPartCode: 'TUF GAMING B650-PLUS WIFI' },
            [feature('PCI Express x16 (Gen 4.x) slots', '1')],
            'Motherboard'
        );
        assert.deepEqual(mapped.specs.gpuSlots, ['PCIe x16 (Gen 4.x)']);
    });

    it('normalizes motherboard form factors to schema-valid values', () => {
        const mapped = mapIcecatProduct(
            { Brand: 'ASUS', ProductName: 'B650M', BrandPartCode: 'B650M' },
            [feature('Motherboard form factor', 'Micro ATX')],
            'Motherboard'
        );
        assert.equal(mapped.specs.formFactor, 'mATX');
    });

    it('maps a single recognized case form factor to the schema string field', () => {
        const mapped = mapIcecatProduct(
            { Brand: 'ASUS', ProductName: 'AP201', BrandPartCode: 'AP201' },
            [feature('Supported motherboard form factors', 'Micro ATX')],
            'Case'
        );
        assert.equal(mapped.specs.formFactor, 'mATX');
    });

    it('maps several case form factors to the preserved list instead of an invalid string', () => {
        const mapped = mapIcecatProduct(
            { Brand: 'ASUS', ProductName: 'GT301', BrandPartCode: 'GT301' },
            [feature('Supported motherboard form factors', 'ATX, Micro ATX')],
            'Case'
        );
        assert.equal('formFactor' in mapped.specs, false);
        assert.deepEqual(mapped.specs.supportedFormFactors, ['ATX', 'mATX']);
    });

    it('produces case specs that pass the Chapter 4 category validator', () => {
        const { validateSpecs } = require('../src/domain/catalog/categorySpecs') as { validateSpecs: (c: string, s: unknown) => { ok: boolean; issues: string[] } };
        const mapped = mapIcecatProduct(
            { Brand: 'ASUS', ProductName: 'B650M', BrandPartCode: 'B650M' },
            [feature('Motherboard form factor', 'Micro ATX')],
            'Motherboard'
        );
        const result = validateSpecs('Motherboard', mapped.specs);
        assert.equal(result.ok, true);
        assert.deepEqual(result.issues, []);
    });

    it('does not infer PSU power consumption from recommended-PSU capacity', () => {
        const mapped = mapIcecatProduct(
            { Brand: 'ASUS', ProductName: 'Dual RTX 4060', BrandPartCode: 'DUAL-RTX4060-O8G' },
            [feature('Minimum system power supply', '550 W')],
            'GPU'
        );
        assert.deepEqual(mapped.specs, {});
    });

    it('rejects a numeric value with an unrecognized unit instead of guessing', () => {
        const mapped = mapIcecatProduct(AMD_CPU_INFO, [feature('Thermal Design Power (TDP)', 'sixty-five')], 'CPU');
        assert.equal('tdpWatts' in mapped.specs, false);
    });
});

describe('icecatCategoryMismatch', () => {
    it('reports a mismatch between the source and requested category', () => {
        const mismatch = icecatCategoryMismatch(AMD_CPU_INFO, 'Motherboard');
        assert.match(mismatch ?? '', /does not match/);
    });

    it('accepts the matching category', () => {
        assert.equal(icecatCategoryMismatch(AMD_CPU_INFO, 'CPU'), null);
    });

    it('recognizes the live Icecat Memory Modules category regardless of capitalization', () => {
        const ramInfo = { Category: { Name: { Value: ' Memory Modules ' } } };
        assert.equal(icecatCategoryMismatch(ramInfo, 'RAM'), null);
        assert.match(icecatCategoryMismatch(ramInfo, 'CPU') ?? '', /does not match/);
    });
});

const EVOMAG_PAGE = `
<html><body>
  <h1>ASUS Dual GeForce RTX 4060 OC Edition 8GB GDDR6</h1>
  <div itemscope itemtype="https://schema.org/Product">
    <meta itemprop="mpn" content="DUAL-RTX4060-O8G">
    <meta itemprop="price" content="1349.99" >
    <meta itemprop="priceCurrency" content="RON">
    <link itemprop="availability" href="https://schema.org/InStock">
    <div data-price="1349.99">1.349,99 Lei</div>
  </div>
</body></html>`;

describe('parseEvomagPage', () => {
    it('parses the offer microdata with the markup cross-check', () => {
        const parsed = parseEvomagPage(EVOMAG_PAGE);
        assert.equal(parsed.status, 'parsed');
        assert.equal(parsed.mpn, 'DUAL-RTX4060-O8G');
        assert.equal(parsed.priceRon, '1349.99');
        assert.equal(parsed.currency, 'RON');
        assert.equal(parsed.availability, 'in_stock');
        assert.equal(parsed.priceCrossCheck, 'matches_offer_markup');
    });

    it('flags an old price or installment figure via the markup cross-check', () => {
        const html = EVOMAG_PAGE.replace('data-price="1349.99"', 'data-price="1299.99"');
        const parsed = parseEvomagPage(html);
        assert.equal(parsed.status, 'incomplete');
        assert.equal(parsed.priceCrossCheck, 'mismatch');
        assert.match(parsed.issue ?? '', /old price|installments|unrelated/);
    });

    it('reports a page without a structured price as incomplete', () => {
        const html = '<html><body><h1>Product</h1><div data-price="100">100</div></body></html>';
        const parsed = parseEvomagPage(html);
        assert.equal(parsed.status, 'incomplete');
        assert.equal(parsed.priceCrossCheck, 'no_price');
        assert.equal(parsed.priceRon, undefined);
    });

    it('rejects a zero structured price', () => {
        const html = EVOMAG_PAGE.replace('content="1349.99"', 'content="0.00"');
        const parsed = parseEvomagPage(html);
        assert.equal(parsed.status, 'incomplete');
        assert.match(parsed.issue ?? '', /not a usable positive decimal/);
    });

    it('maps unsupported availability values to unknown', () => {
        const html = EVOMAG_PAGE.replace('/InStock', '/PreOrder');
        const parsed = parseEvomagPage(html);
        assert.equal(parsed.availability, 'unknown');
    });
});
