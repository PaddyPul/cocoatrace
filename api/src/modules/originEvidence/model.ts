import { z } from 'zod';
import { ValidationError } from '../../errors';

const identifier = z.string().trim().min(1).max(100);
const label = z.string().trim().min(1).max(300);
const grams = z.number().int().positive().max(1e12);
const decimalDegrees = z.number().finite();
const position = z.tuple([decimalDegrees.min(-180).max(180), decimalDegrees.min(-90).max(90)]);
const geometry = z.discriminatedUnion('type', [
  z.object({ type: z.literal('Point'), coordinates: position }),
  z.object({
    type: z.literal('Polygon'),
    coordinates: z.array(z.array(position).min(4).max(1000)).min(1).max(20),
  }),
]);
export const originPlotSchema = z.object({
  id: identifier,
  producer: label,
  plotCode: label.optional(),
  country: z.string().regex(/^[A-Z]{2}$/),
  hectares: z.number().positive().max(1e8),
  geometry: geometry.nullable(),
  locationEvidence: label.optional(),
  landUseEvidence: label.optional(),
  legalityEvidence: label.optional(),
});
const input = z.object({ lotId: identifier, grams });
const activity = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('receipt'),
    lotId: identifier,
    reference: label,
    plotId: identifier.nullable(),
    supplierIntake: z
      .object({
        ingredient: identifier,
        supplier: identifier,
        supplierLot: identifier,
        country: z.string().regex(/^[A-Z]{2}$/),
        evidenceReference: identifier,
        allergens: z.array(identifier).max(30),
        plotEvidenceRequired: z.boolean(),
      })
      .optional(),
    grams,
  }),
  z.object({
    kind: z.literal('process'),
    lotId: identifier,
    reference: label,
    inputs: z.array(input).min(1).max(100),
    grams,
    lossGrams: grams.or(z.literal(0)),
    productCode: z
      .string()
      .regex(/^\d{4}(?:\d{2})?(?:\d{2})?$/)
      .optional(),
    eventType: z.enum(['blend', 'process', 'package', 'repack']).optional(),
  }),
]);

export const evidenceSchema = z.object({
  productCode: z.string().regex(/^\d{4}(?:\d{2})?(?:\d{2})?$/),
  productionPeriod: label,
  plots: z.array(originPlotSchema).max(1000),
  activities: z.array(activity).min(1).max(3000),
  finishedProduct: z
    .object({
      productRef: identifier,
      version: identifier,
      name: identifier,
      market: identifier,
      productCode: identifier,
      ingredients: z.array(identifier),
      allergens: z.array(identifier),
      packing: z.object({
        labelVersion: identifier,
        labelProductRef: identifier,
        packageReference: identifier,
        packSize: identifier,
        bestBefore: z.string().optional(),
        ingredients: z.array(identifier),
        allergens: z.array(identifier),
        note: z.string().optional(),
      }),
    })
    .optional(),
  allocations: z.array(input).min(1).max(100),
});
export type OriginEvidence = z.infer<typeof evidenceSchema>;

export function assessOriginEvidence(evidence: OriginEvidence, expectedGrams?: number) {
  const plots = new Map(evidence.plots.map((plot) => [plot.id, plot]));
  if (plots.size !== evidence.plots.length) throw new ValidationError('Plot IDs must be unique');

  const lots = new Map<string, { remaining: number; ancestors: (string | null)[] }>();
  function consume(entries: z.infer<typeof input>[]) {
    let total = 0;
    const ancestors = new Set<string | null>();
    for (const entry of entries) {
      const lot = lots.get(entry.lotId);
      if (!lot || lot.remaining < entry.grams)
        throw new ValidationError(`Missing lot or insufficient quantity: ${entry.lotId}`);
      lot.remaining -= entry.grams;
      total += entry.grams;
      for (const origin of lot.ancestors) ancestors.add(origin);
    }
    return { total, ancestors: [...ancestors] };
  }

  for (const event of evidence.activities) {
    if (lots.has(event.lotId)) throw new ValidationError(`Duplicate lot: ${event.lotId}`);
    if (event.kind === 'receipt') {
      if (event.plotId && !plots.has(event.plotId))
        throw new ValidationError(`Unknown plot: ${event.plotId}`);
      lots.set(event.lotId, {
        remaining: event.grams,
        ancestors:
          event.plotId || event.supplierIntake?.plotEvidenceRequired !== false
            ? [event.plotId]
            : [],
      });
    } else {
      const { total, ancestors } = consume(event.inputs);
      if (total !== event.grams + event.lossGrams)
        throw new ValidationError(`Input, output and loss do not reconcile: ${event.lotId}`);
      lots.set(event.lotId, { remaining: event.grams, ancestors });
    }
  }

  const { total, ancestors } = consume(evidence.allocations);
  const blockers: string[] = [];
  if (expectedGrams !== undefined && expectedGrams !== total)
    blockers.push('Allocated quantity must equal the contracted shipment quantity.');
  if (ancestors.includes(null)) blockers.push('A contributing receipt has no identified plot.');
  const plotIds = ancestors
    .filter((id): id is string => id !== null)
    .sort((a, b) => a.localeCompare(b, 'en') || (a < b ? -1 : Number(a > b)));
  for (const id of plotIds) {
    const plot = plots.get(id)!;
    const { geometry } = plot;
    if (!geometry || (plot.hectares > 4 && geometry.type !== 'Polygon'))
      blockers.push(`${id}: required plot geometry is missing.`);
    if (geometry?.type === 'Polygon') {
      for (const ring of geometry.coordinates) {
        const first = ring[0];
        const last = ring[ring.length - 1];
        const vertices = new Set(ring.slice(0, -1).map((point) => point.join(',')));
        const twiceArea = ring.slice(1).reduce((area, point, index) => {
          const previous = ring[index];
          return area + previous[0] * point[1] - point[0] * previous[1];
        }, 0);
        if (first[0] !== last[0] || first[1] !== last[1] || vertices.size < 3 || twiceArea === 0) {
          blockers.push(`${id}: plot polygon contains an invalid ring.`);
          break;
        }
      }
    }
    if (!plot.locationEvidence) blockers.push(`${id}: location evidence reference is missing.`);
    if (!plot.landUseEvidence) blockers.push(`${id}: land-use evidence reference is missing.`);
    if (!plot.legalityEvidence)
      blockers.push(`${id}: legal-production evidence reference is missing.`);
  }
  return { shipmentGrams: total, plotIds, blockers };
}
