import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assessOriginEvidence, evidenceSchema } from './model';

function fixture(name: string) {
  return evidenceSchema.parse(
    JSON.parse(
      readFileSync(
        resolve(__dirname, `../../../test/fixtures/origin-evidence/karatina-${name}.json`),
        'utf8',
      ),
    ),
  );
}

describe('shipment origin evidence', () => {
  it('keeps all contributing plots when a shared lot is only partly allocated', () => {
    expect(assessOriginEvidence(fixture('corrected'), 240000)).toEqual({
      shipmentGrams: 240000,
      plotIds: ['A', 'B', 'C'],
      blockers: [],
    });
  });

  it('holds the shipment if any contributing receipt lacks an identified plot', () => {
    expect(assessOriginEvidence(fixture('unresolved'), 240000).blockers).toEqual([
      'A contributing receipt has no identified plot.',
    ]);
  });

  it('rejects over-allocation and processing outputs that fail to reconcile', () => {
    const document = fixture('corrected');
    document.allocations.push({ lotId: 'green-coffee', grams: 30001 });
    expect(() => assessOriginEvidence(document)).toThrow('insufficient quantity');
    document.activities[3].grams++;
    expect(() => assessOriginEvidence(document)).toThrow('do not reconcile');
  });

  it('requires a polygon for a contributing plot larger than four hectares', () => {
    const document = fixture('corrected');
    document.plots[2].geometry = { type: 'Point', coordinates: [37.13, -0.49] };
    expect(assessOriginEvidence(document, 241000).blockers).toEqual([
      'Allocated quantity must equal the contracted shipment quantity.',
      'C: required plot geometry is missing.',
    ]);
  });
});
