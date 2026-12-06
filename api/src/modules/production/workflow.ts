import { freeHoldingKgSql } from '../../services/holdingStockSql';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { query } from '../../db';
import { ConflictError, NotFoundError, ValidationError } from '../../errors';
import { lockHoldingListings, pendingTransferQuantity } from '../../services/inventoryIntegrity';
import { TRACE_LIMITS, checkTraceSize } from '../trace/limits';
import { inTradeTransaction, recordTradeAudit, type TradeActor } from '../trading/transaction';
import { activeBatchRecallSql, assertBatchNotRecalled, lockRecallBoundary } from '../recall/safety';
import {
  recordActivity,
  registerPlot,
  type OriginActivity,
  type OriginPlot,
} from '../originEvidence/lineage';
import {
  assertFinishedBatchReleased,
  ownedFinishedSpec,
  verifyActualIngredients,
  type FinishedSpec,
} from './finishedProducts';
import type { OriginEvidence } from '../originEvidence/model';

export const productionInput = z.object({
  finishedSpecId: z.string().uuid().optional(),
  reference: z.string().trim().min(1).max(100),
  productCode: z.string().regex(/^\d{4}(?:\d{2})?(?:\d{2})?$/),
  eventType: z.enum(['blend', 'process', 'package', 'repack']),
  outputGrams: z.number().int().positive().max(999_999_999_999),
  lossGrams: z.number().int().nonnegative().max(999_999_999_999),
  inputs: z
    .array(
      z.object({
        holdingId: z.string().uuid(),
        harvestDeclaration: z
          .object({
            name: z.string().trim().min(1).max(200),
            allergens: z.array(z.string().trim().min(1).max(100)).max(50),
          })
          .optional(),
        grams: z.number().int().positive().max(999_999_999_999),
      }),
    )
    .min(1)
    .max(50),
});

type Holding = {
  id: string;
  batch_id: string;
  quantity_kg: string;
  warehouse_location: string | null;
  crop: string;
  lot_id: string;
  external_id: string | null;
  recorded_activity: OriginActivity | null;
  component_spec: FinishedSpec | null;
  component_spec_id: string | null;
  product_name: string;
  batch_kg: string;
  harvest_date: string;
  plot_ids: string[];
  plot_id: string | null;
  plot_code: string | null;
  farm_name: string | null;
  country: string | null;
  hectares: string | null;
  lat: string | null;
  lng: string | null;
  source_name: string | null;
  source_country: string | null;
};

const stockFields = `h.id,h.batch_id,h.quantity_kg,h.warehouse_location,b.crop,
  ml.id AS lot_id,ml.product_name,origin.external_id,origin.activity AS recorded_activity,spec.specification AS component_spec,spec.id AS component_spec_id,b.quantity_kg AS batch_kg,
  b.harvest_date::text,b.plot_ids,plot.id AS plot_id,plot.plot_code,f.name AS farm_name,f.country,
  plot.area_hectares AS hectares,plot.gps_lat AS lat,plot.gps_lng AS lng,b.source_name,b.source_country
`;
const stockScope = `FROM batch_holdings h JOIN harvest_batches b ON b.id=h.batch_id
  JOIN material_lots ml ON ml.batch_id=b.id
  LEFT JOIN origin_lots origin ON origin.lot_id=ml.id AND origin.seller_id=h.holder_organization_id
  LEFT JOIN finished_batch_releases release ON release.batch_id=b.id
  LEFT JOIN finished_product_specs spec ON spec.id=release.spec_id
  LEFT JOIN farms f ON f.id=b.farm_id
  LEFT JOIN farm_plots plot ON plot.id=b.plot_ids[1] AND plot.farm_id=f.id
  WHERE h.holder_organization_id=$1 AND h.status='available'
    AND ml.owner_organization_id=$1 AND (release.batch_id IS NULL OR release.released_at IS NOT NULL)
    AND (origin.lot_id IS NOT NULL OR (cardinality(b.plot_ids)=1 AND plot.id IS NOT NULL))`;

export async function productionStock(sellerId: string, search: string) {
  const { rows } = await query<Holding & { free_kg: string }>(
    `SELECT (${freeHoldingKgSql}) AS free_kg,${stockFields} ${stockScope}
      AND (${freeHoldingKgSql})>0 AND NOT (${activeBatchRecallSql('h.batch_id')})
      AND ($2='' OR strpos(lower(concat_ws(' ',b.crop,f.name,b.source_name,h.batch_id,plot.plot_code,origin.activity->'supplierIntake'->>'ingredient',origin.activity->'supplierIntake'->>'supplierLot')),lower($2))>0)
      ORDER BY h.created_at DESC,h.id LIMIT 101`,
    [sellerId, search],
  );
  const recent = await query<{ id: string; name: string }>(
    `SELECT b.id, concat_ws(' · ', b.crop, ol.activity->>'reference') AS name
     FROM origin_lots ol JOIN material_lots ml ON ml.id=ol.lot_id
     JOIN harvest_batches b ON b.id=ml.batch_id
     WHERE ol.seller_id=$1 AND b.current_holder_id=$1 AND ol.activity->>'kind'='process'
     ORDER BY ml.produced_at DESC NULLS LAST, b.id DESC LIMIT 5`,
    [sellerId],
  );
  return {
    items: rows.slice(0, 100).map((row) => ({
      id: row.id,
      batchId: row.batch_id,
      crop: row.crop,
      quantityKg: Number(row.free_kg),
      source: row.source_name ?? row.farm_name ?? row.batch_id,
      plotCode: row.plot_code,
      supplierLot:
        row.recorded_activity?.kind === 'receipt'
          ? row.recorded_activity.supplierIntake?.supplierLot
          : undefined,
      ingredient:
        row.recorded_activity?.kind === 'receipt'
          ? row.recorded_activity.supplierIntake?.ingredient
          : row.component_spec?.name,
      needsHarvestDeclaration: Boolean(
        row.plot_id &&
          (!row.recorded_activity ||
            (row.recorded_activity.kind === 'receipt' && !row.recorded_activity.supplierIntake)),
      ),
    })),
    hasMore: rows.length > 100,
    recent: recent.rows,
  };
}

async function reserveInput(client: PoolClient, holding: Holding, grams: number, sellerId: string) {
  await assertBatchNotRecalled(client, holding.batch_id);
  await assertFinishedBatchReleased(client, holding.batch_id);
  await lockHoldingListings(client, holding.id);
  const {
    rows: [{ listed }],
  } = await client.query<{ listed: string }>(
    `SELECT COALESCE(SUM(available_quantity_kg),0) AS listed FROM listings
      WHERE holding_id=$1 AND active AND (expires_at IS NULL OR expires_at>clock_timestamp())`,
    [holding.id],
  );
  const heldGrams = Math.round(Number(holding.quantity_kg) * 1000);
  const committed =
    Math.round(Number(listed) * 1000) +
    Math.round((await pendingTransferQuantity(client, holding.id)) * 1000);
  if (grams > heldGrams - committed)
    throw new ConflictError('A selected holding has insufficient unlisted and unreserved stock.');
  if (grams === heldGrams) {
    await client.query("UPDATE batch_holdings SET status='consumed' WHERE id=$1", [holding.id]);
  } else {
    await client.query('UPDATE batch_holdings SET quantity_kg=$2 WHERE id=$1', [
      holding.id,
      (heldGrams - grams) / 1000,
    ]);
    await client.query(
      `INSERT INTO batch_holdings(batch_id, holder_organization_id, quantity_kg, warehouse_location, status)
       VALUES($1,$2,$3,$4,'consumed')`,
      [holding.batch_id, sellerId, grams / 1000, holding.warehouse_location],
    );
  }
}

async function registerHarvestIntake(client: PoolClient, holding: Holding, sellerId: string) {
  if (!holding.plot_id || !holding.country || !holding.hectares || !holding.farm_name)
    throw new ConflictError('Choose a harvest batch linked to one registered plot.');
  const active = await client.query(
    `SELECT 1 FROM recall_origin_plots held JOIN recall_notices notice ON notice.id=held.recall_id
     WHERE held.seller_id=$1 AND held.plot_id=$2 AND notice.status='active'`,
    [sellerId, holding.plot_id],
  );
  if (active.rowCount) throw new ConflictError('This production plot is on an active recall.');
  const { rows } = await client.query(
    'SELECT 1 FROM origin_plots WHERE seller_id=$1 AND external_id=$2',
    [sellerId, holding.plot_id],
  );
  if (!rows.length) {
    const plot: OriginPlot = {
      id: holding.plot_id,
      plotCode: holding.plot_code ?? undefined,
      producer: holding.farm_name,
      country: holding.country.trim(),
      hectares: Number(holding.hectares),
      geometry:
        holding.lat !== null && holding.lng !== null
          ? { type: 'Point', coordinates: [Number(holding.lng), Number(holding.lat)] }
          : null,
    };
    await registerPlot(client, sellerId, plot);
  }
  const activity: OriginActivity = {
    kind: 'receipt',
    lotId: holding.batch_id,
    reference: `Harvest ${holding.batch_id}`,
    plotId: holding.plot_id,
    grams: Math.round(Number(holding.batch_kg) * 1000),
  };
  await client.query(
    `INSERT INTO origin_lots(seller_id,external_id,lot_id,activity,plot_id,receipt_reference)
     VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(seller_id,external_id) DO NOTHING`,
    [
      sellerId,
      holding.batch_id,
      holding.lot_id,
      { ...activity, plotId: null },
      holding.plot_id,
      activity.reference,
    ],
  );
  return activity.lotId;
}

export async function recordProduction(actor: TradeActor, data: z.infer<typeof productionInput>) {
  const requested = new Map(data.inputs.map((input) => [input.holdingId, input.grams]));
  if (requested.size !== data.inputs.length) throw new ValidationError('Select each holding once.');
  if (
    data.inputs.reduce((sum, input) => sum + input.grams, 0) !==
    data.outputGrams + data.lossGrams
  )
    throw new ValidationError('Input must equal output plus recorded loss.');
  return inTradeTransaction(async (client) => {
    await lockRecallBoundary(client);
    const sellerId = actor.organizationId;
    const { rows } = await client.query<Holding>(
      `SELECT ${stockFields} ${stockScope} AND h.id=ANY($2::uuid[]) ORDER BY h.id FOR UPDATE OF h`,
      [sellerId, [...requested.keys()]],
    );
    if (rows.length !== requested.size) throw new NotFoundError('Available production input');
    const [first] = rows;
    const spec = data.finishedSpecId
      ? await ownedFinishedSpec(client, sellerId, data.finishedSpecId)
      : null;
    const declarations = new Map(
      data.inputs.map((input) => [input.holdingId, input.harvestDeclaration]),
    );
    const packing = data.eventType === 'package' || data.eventType === 'repack';
    if (spec && spec.productCode !== data.productCode)
      throw new ConflictError('Use the product code from the selected recipe.');
    if (spec && packing) {
      if (rows.some((row) => row.component_spec_id !== data.finishedSpecId))
        throw new ConflictError('Choose released batches made with this exact recipe version.');
      if (data.lossGrams !== 0)
        throw new ConflictError('Record any ingredient loss before packing or repacking.');
    }
    if (spec && !packing) {
      verifyActualIngredients(
        spec,
        rows.map((row) => {
          const intake =
            row.recorded_activity?.kind === 'receipt'
              ? row.recorded_activity.supplierIntake
              : undefined;
          if (intake)
            return {
              name: intake.ingredient,
              allergens: intake.allergens,
              grams: requested.get(row.id)!,
            };
          if (row.component_spec)
            return {
              name: row.component_spec.name,
              allergens: row.component_spec.allergens,
              grams: requested.get(row.id)!,
            };
          const declaration = declarations.get(row.id);
          if (
            declaration &&
            row.plot_id &&
            (!row.recorded_activity || row.recorded_activity.kind === 'receipt')
          ) {
            return { ...declaration, grams: requested.get(row.id)! };
          }
          const label = row.source_name ?? row.farm_name ?? row.product_name;
          throw new ConflictError(
            `Declare the ingredient and allergens for ${label} (batch ${row.batch_id.slice(0, 8)}) before using it in this recipe.`,
          );
        }),
      );
    }
    if (!spec && rows.some((row) => row.component_spec))
      throw new ConflictError(
        'Use a finished product specification when transforming released finished products.',
      );
    if (
      !spec &&
      rows.some(
        (row) =>
          row.crop !== first.crop ||
          (row.external_id &&
            row.product_name.startsWith('Origin evidence ') &&
            row.product_name !== `Origin evidence ${data.productCode}`),
      )
    )
      throw new ConflictError('Use inputs of the same crop and existing product classification.');
    const { rowCount } = await client.query(
      `SELECT 1 FROM origin_lots WHERE seller_id=$1 AND activity->>'kind'='process'
       AND activity->>'reference'=$2 LIMIT 1`,
      [sellerId, data.reference],
    );
    if (rowCount) throw new ConflictError('This production reference is already recorded.');
    const lots = new Map<string, string>();
    const inputs = new Map<string, number>();
    for (const row of rows) {
      const grams = requested.get(row.id)!;
      await reserveInput(client, row, grams, sellerId);
      const externalId = row.external_id ?? (await registerHarvestIntake(client, row, sellerId));
      lots.set(externalId, row.lot_id);
      inputs.set(externalId, (inputs.get(externalId) ?? 0) + grams);
    }
    const outputId = randomUUID();
    const output: OriginActivity = {
      kind: 'process',
      lotId: outputId,
      reference: data.reference,
      ...(spec ? { productCode: spec.productCode } : {}),
      eventType: data.eventType,
      inputs: [...inputs].map(([lotId, grams]) => ({ lotId, grams })),
      grams: data.outputGrams,
      lossGrams: data.lossGrams,
    };
    await recordActivity(client, sellerId, data.productCode, output, lots);
    const outputLotId = lots.get(outputId)!;
    const {
      rows: [batch],
    } = await client.query<{ id: string }>(
      `INSERT INTO harvest_batches(id,crop,harvest_date,quantity_kg,current_holder_id,source_mode,source_name,source_country)
       VALUES($1,$2,CURRENT_DATE,$3,$4,'direct_inventory',$5,$6) RETURNING id`,
      [
        outputId,
        spec?.name ?? first.crop,
        data.outputGrams / 1000,
        sellerId,
        data.reference,
        rows.every(
          (row) => (row.country ?? row.source_country) === (first.country ?? first.source_country),
        )
          ? (first.country ?? first.source_country)
          : null,
      ],
    );
    await client.query('UPDATE material_lots SET batch_id=$2 WHERE id=$1', [outputLotId, batch.id]);
    await client.query(
      'INSERT INTO batch_holdings(batch_id,holder_organization_id,quantity_kg) VALUES($1,$2,$3)',
      [batch.id, sellerId, data.outputGrams / 1000],
    );
    if (spec)
      await client.query('INSERT INTO finished_batch_releases(batch_id,spec_id) VALUES($1,$2)', [
        batch.id,
        data.finishedSpecId,
      ]);
    await recordTradeAudit(client, actor, 'production.record', 'harvest_batch', batch.id, {
      method: data.eventType,
      reference: data.reference,
      inputs: data.inputs,
      outputGrams: data.outputGrams,
      lossGrams: data.lossGrams,
    });
    return { batchId: batch.id };
  });
}

export async function shipmentProductionEvidence(
  execute: typeof query,
  shipmentId: string,
  sellerId: string,
) {
  const {
    rows: [root],
  } = await execute<{
    lot_id: string;
    external_id: string;
    product_name: string;
    quantity_kg: string;
    specification: FinishedSpec | null;
    packing: NonNullable<OriginEvidence['finishedProduct']>['packing'] | null;
  }>(
    `SELECT origin.lot_id,origin.external_id,ml.product_name,c.quantity_kg,spec.specification,r.packing
     FROM shipments sh JOIN sales_contracts c ON c.id=sh.contract_id
     JOIN batch_holdings h ON h.id=c.holding_id JOIN material_lots ml ON ml.batch_id=h.batch_id
     JOIN origin_lots origin ON origin.lot_id=ml.id
     LEFT JOIN finished_batch_releases r ON r.batch_id=h.batch_id
     LEFT JOIN finished_product_specs spec ON spec.id=r.spec_id
     WHERE sh.id=$1 AND origin.seller_id=$2 AND origin.activity->>'kind'='process'`,
    [shipmentId, sellerId],
  );
  if (!root) return null;
  const { rows } = await execute<{
    activity: OriginActivity;
    plot_id: string | null;
    plot_code: string | null;
    plot: OriginPlot | null;
    produced: string;
    depth: number;
    product_name: string;
  }>(
    `WITH RECURSIVE lineage(id,depth) AS (
       SELECT $1::uuid,0
       UNION
       SELECT e.source_lot_id,l.depth+1 FROM lineage l JOIN lot_genealogy_edges e ON e.destination_lot_id=l.id
       WHERE l.depth<=$3
     ), deepest AS (SELECT id,max(depth) AS depth FROM lineage GROUP BY id)
     SELECT origin.activity,origin.plot_id,plot.evidence AS plot,COALESCE(source.harvest_date, (ml.produced_at AT TIME ZONE 'UTC')::date)::text AS produced,l.depth,ml.product_name
     FROM deepest l JOIN origin_lots origin ON origin.lot_id=l.id AND origin.seller_id=$2
     JOIN material_lots ml ON ml.id=l.id
     LEFT JOIN harvest_batches source ON source.id=ml.batch_id
     LEFT JOIN origin_plots plot ON plot.seller_id=origin.seller_id AND plot.external_id=origin.plot_id
     ORDER BY l.depth DESC,origin.external_id LIMIT $4`,
    [root.lot_id, sellerId, TRACE_LIMITS.depth, TRACE_LIMITS.seeds + 1],
  );
  checkTraceSize(rows.length, TRACE_LIMITS.seeds, 'SEEDS_LIMIT');
  checkTraceSize(rows[0]?.depth ?? 0, TRACE_LIMITS.depth, 'DEPTH_LIMIT');
  const activities = rows.map(
    (row): OriginActivity =>
      row.activity.kind === 'receipt'
        ? { ...row.activity, plotId: row.plot_id }
        : row.activity.productCode || row.product_name === root.product_name
          ? row.activity
          : { ...row.activity, productCode: row.product_name.replace('Origin evidence ', '') },
  );
  const dates = rows
    .filter((row) => row.activity.kind === 'receipt')
    .map((row) => row.produced)
    .sort();
  const result: OriginEvidence = {
    productCode: root.product_name.replace('Origin evidence ', ''),
    productionPeriod: `${dates[0]} to ${dates.at(-1)}`,
    plots: [
      ...new Map(
        rows.flatMap((row) => (row.plot ? [[row.plot.id, row.plot] as const] : [])),
      ).values(),
    ],
    activities,
    ...(root.specification && root.packing
      ? {
          finishedProduct: {
            productRef: root.specification.productRef,
            version: root.specification.version,
            name: root.specification.name,
            market: root.specification.market,
            productCode: root.specification.productCode,
            ingredients: root.specification.ingredients,
            allergens: root.specification.allergens,
            packing: root.packing,
          },
        }
      : {}),
    allocations: [{ lotId: root.external_id, grams: Math.round(Number(root.quantity_kg) * 1000) }],
  };
  return result;
}
