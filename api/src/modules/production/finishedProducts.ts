import { randomUUID } from 'node:crypto';
import { recordActivity, registerPlot } from '../originEvidence/lineage';
import { originPlotSchema } from '../originEvidence/model';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { query } from '../../db';
import { ConflictError, NotFoundError, ValidationError } from '../../errors';
import { assertBatchNotRecalled, lockRecallBoundary } from '../recall/safety';
import { inTradeTransaction, recordTradeAudit, type TradeActor } from '../trading/transaction';

const name = z.string().trim().min(1).max(100);
const allergens = z.array(name).max(30);
const productCode = z.string().regex(/^\d{4}(?:\d{2})?(?:\d{2})?$/);
const grams = z.number().int().positive().max(999_999_999_999);
export const finishedSpecSchema = z.object({
  productRef: name,
  version: name,
  name,
  productCode,
  market: name,
  ingredients: z.array(name).min(2).max(50),
  ingredientGrams: z.array(grams).min(2).max(50),
  allergens,
});
export type FinishedSpec = z.infer<typeof finishedSpecSchema>;
export const supplierIntakeSchema = z.object({
  ingredient: name,
  supplier: name,
  supplierLot: name,
  country: z.string().regex(/^[A-Z]{2}$/),
  grams,
  evidenceReference: name,
  allergens,
  plotEvidenceRequired: z.boolean().default(true),
  plot: originPlotSchema.optional(),
  sourcePlotId: z.string().uuid().optional(),
});
export const packingSchema = z.object({
  labelVersion: name,
  labelProductRef: name,
  packageReference: name,
  packSize: name,
  bestBefore: z.string().date().optional(),
  ingredients: z.array(name).min(1).max(50),
  allergens,
  note: z.string().trim().min(1).max(1000),
});

export function ingredientKey(value: string) {
  return value.trim().toLowerCase();
}

function matchingSet(expected: string[], actual: string[]) {
  const required = new Set(expected.map(ingredientKey));
  const supplied = new Set(actual.map(ingredientKey));
  return (
    required.size === supplied.size &&
    actual.length === supplied.size &&
    [...required].every((item) => supplied.has(item))
  );
}

export async function createFinishedSpec(actor: TradeActor, input: FinishedSpec) {
  if (
    input.ingredients.length !== input.ingredientGrams.length ||
    input.ingredientGrams.some(
      (value, index) => index > 0 && value > input.ingredientGrams[index - 1],
    )
  )
    throw new ValidationError(
      'Supply a recipe weight for each ingredient in descending weight order.',
    );
  if (
    !matchingSet(input.ingredients, input.ingredients) ||
    !matchingSet(input.allergens, input.allergens)
  )
    throw new ValidationError('Ingredient and allergen declarations must not contain duplicates.');
  return inTradeTransaction(async (client) => {
    const {
      rows: [spec],
    } = await client.query<{ id: string }>(
      `INSERT INTO finished_product_specs(supplier_id,product_ref,version,specification)
       VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id`,
      [actor.organizationId, input.productRef, input.version, input],
    );
    if (!spec) throw new ConflictError('This product specification version already exists.');
    await recordTradeAudit(
      client,
      actor,
      'production.spec.create',
      'finished_product_spec',
      spec.id,
    );
    return spec;
  });
}

export async function finishedSpecs(supplierId: string) {
  const { rows } = await query<{ id: string; specification: FinishedSpec }>(
    'SELECT id,specification FROM finished_product_specs WHERE supplier_id=$1 ORDER BY product_ref, version LIMIT 100',
    [supplierId],
  );
  return rows;
}

export async function ownedFinishedSpec(client: PoolClient, supplierId: string, id: string) {
  const {
    rows: [spec],
  } = await client.query<{ specification: FinishedSpec }>(
    'SELECT specification FROM finished_product_specs WHERE id=$1 AND supplier_id=$2',
    [id, supplierId],
  );
  if (!spec) throw new NotFoundError('Finished product specification');
  return spec.specification;
}

export function verifyActualIngredients(
  spec: FinishedSpec,
  components: { name: string; allergens: string[]; grams: number }[],
) {
  const names = [...new Map(components.map(({ name }) => [ingredientKey(name), name])).values()];
  const actualAllergens = [
    ...new Set(components.flatMap((item) => item.allergens.map(ingredientKey))),
  ];
  if (!matchingSet(spec.ingredients, names) || !matchingSet(spec.allergens, actualAllergens))
    throw new ConflictError(
      'Actual ingredients or allergens differ from this product specification.',
    );
  const used = new Map<string, number>();
  for (const component of components) {
    const key = ingredientKey(component.name);
    used.set(key, (used.get(key) ?? 0) + component.grams);
  }
  const recipeTotal = spec.ingredientGrams.reduce((sum, value) => sum + BigInt(value), 0n);
  const inputTotal = components.reduce((sum, component) => sum + BigInt(component.grams), 0n);
  if (
    spec.ingredients.some(
      (item, index) =>
        BigInt(used.get(ingredientKey(item)) ?? 0) * recipeTotal !==
        BigInt(spec.ingredientGrams[index]) * inputTotal,
    )
  )
    throw new ConflictError(
      'Actual ingredient weights do not match the approved recipe proportions.',
    );
}

export async function assertFinishedBatchReleased(client: PoolClient, batchId: string) {
  const { rowCount } = await client.query(
    'SELECT 1 FROM finished_batch_releases WHERE batch_id=$1 AND released_at IS NULL',
    [batchId],
  );
  if (rowCount)
    throw new ConflictError('Review the packaged label and release this finished batch first.');
}

export async function finishedRelease(batchId: string, supplierId: string) {
  const {
    rows: [row],
  } = await query<{ specification: FinishedSpec; packing: unknown; released_at: string | null }>(
    `SELECT spec.specification,r.packing,r.released_at
     FROM finished_batch_releases r JOIN finished_product_specs spec ON spec.id=r.spec_id
     WHERE r.batch_id=$1 AND spec.supplier_id=$2`,
    [batchId, supplierId],
  );
  return row ?? null;
}

export async function releaseFinishedBatch(
  actor: TradeActor,
  batchId: string,
  packing: z.infer<typeof packingSchema>,
) {
  return inTradeTransaction(async (client) => {
    await lockRecallBoundary(client);
    const {
      rows: [record],
    } = await client.query<{ specification: FinishedSpec; released_at: Date | null }>(
      `SELECT spec.specification,r.released_at FROM finished_batch_releases r
       JOIN finished_product_specs spec ON spec.id=r.spec_id
       WHERE r.batch_id=$1 AND spec.supplier_id=$2 FOR UPDATE OF r`,
      [batchId, actor.organizationId],
    );
    if (!record) throw new NotFoundError('Finished batch');
    if (record.released_at) throw new ConflictError('This batch already has a released label.');
    await assertBatchNotRecalled(client, batchId);
    const expected = record.specification.ingredients.map(ingredientKey);
    const actual = packing.ingredients.map(ingredientKey);
    if (
      packing.labelProductRef !== record.specification.productRef ||
      expected.length !== actual.length ||
      expected.some((item, index) => actual[index] !== item) ||
      !matchingSet(record.specification.allergens, packing.allergens)
    )
      throw new ConflictError(
        'The packaged product reference, ingredients or allergen declaration do not match the specification.',
      );
    await client.query(
      'UPDATE finished_batch_releases SET packing=$2,released_at=NOW(),released_by=$3 WHERE batch_id=$1',
      [batchId, packing, actor.id],
    );
    await recordTradeAudit(client, actor, 'production.release', 'harvest_batch', batchId, {
      labelVersion: packing.labelVersion,
    });
    return { batchId, released: true };
  });
}

export async function receiveSupplierIngredient(
  actor: TradeActor,
  input: z.infer<typeof supplierIntakeSchema>,
) {
  return inTradeTransaction(async (client) => {
    await lockRecallBoundary(client);
    const { plot: suppliedPlot, sourcePlotId, grams, ...intake } = input;
    if (suppliedPlot && sourcePlotId)
      throw new ValidationError('Choose an existing field plot or supply plot evidence.');
    let plot = suppliedPlot;
    if (sourcePlotId) {
      const {
        rows: [source],
      } = await client.query<{
        id: string;
        plot_code: string;
        name: string;
        country: string;
        area_hectares: string;
        gps_lat: string | null;
        gps_lng: string | null;
      }>(
        `SELECT p.id,p.plot_code,f.name,f.country,p.area_hectares,p.gps_lat,p.gps_lng
         FROM farm_plots p JOIN farms f ON f.id=p.farm_id
         WHERE p.id=$1 AND f.farmer_organization_id=$2`,
        [sourcePlotId, actor.organizationId],
      );
      if (!source) throw new NotFoundError('Field plot');
      const {
        rows: [registered],
      } = await client.query<{ evidence: typeof suppliedPlot }>(
        'SELECT evidence FROM origin_plots WHERE seller_id=$1 AND external_id=$2',
        [actor.organizationId, sourcePlotId],
      );
      plot =
        registered?.evidence ??
        originPlotSchema.parse({
          id: source.id,
          plotCode: source.plot_code,
          producer: source.name,
          country: source.country.trim(),
          hectares: Number(source.area_hectares),
          geometry:
            source.gps_lat === null || source.gps_lng === null
              ? null
              : {
                  type: 'Point',
                  coordinates: [Number(source.gps_lng), Number(source.gps_lat)],
                },
        });
    }
    const batchId = randomUUID();
    if (plot) {
      if (plot.country !== input.country)
        throw new ValidationError('Plot and intake countries must match.');
      const existing =
        sourcePlotId &&
        (
          await client.query('SELECT 1 FROM origin_plots WHERE seller_id=$1 AND external_id=$2', [
            actor.organizationId,
            plot.id,
          ])
        ).rowCount;
      if (!existing) await registerPlot(client, actor.organizationId, plot);
    }
    const { rowCount } = await client.query(
      `SELECT 1 FROM origin_lots WHERE seller_id=$1 AND activity->'supplierIntake'->>'supplier'=$2
       AND activity->'supplierIntake'->>'supplierLot'=$3 LIMIT 1`,
      [actor.organizationId, intake.supplier, intake.supplierLot],
    );
    if (rowCount) throw new ConflictError('This supplier lot is already recorded.');
    const lots = new Map<string, string>();
    await recordActivity(
      client,
      actor.organizationId,
      '0000',
      {
        kind: 'receipt',
        lotId: batchId,
        reference: `Supplier receipt ${batchId}`,
        plotId: plot?.id ?? null,
        grams,
        supplierIntake: intake,
      },
      lots,
    );
    await client.query(
      `INSERT INTO harvest_batches(id,crop,harvest_date,quantity_kg,current_holder_id,source_mode,source_name,source_country)
       VALUES($1,$2,CURRENT_DATE,$3,$4,'direct_inventory',$5,$6)`,
      [
        batchId,
        input.ingredient,
        grams / 1000,
        actor.organizationId,
        input.supplier,
        input.country,
      ],
    );
    await client.query('UPDATE material_lots SET batch_id=$2, product_name=$3 WHERE id=$1', [
      lots.get(batchId),
      batchId,
      input.ingredient,
    ]);
    const {
      rows: [holding],
    } = await client.query<{ id: string }>(
      'INSERT INTO batch_holdings(batch_id,holder_organization_id,quantity_kg) VALUES($1,$2,$3) RETURNING id',
      [batchId, actor.organizationId, grams / 1000],
    );
    await recordTradeAudit(client, actor, 'production.intake', 'harvest_batch', batchId);
    return { batchId, holdingId: holding.id };
  });
}
