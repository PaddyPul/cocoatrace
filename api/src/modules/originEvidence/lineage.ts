import type { PoolClient } from 'pg';
import { AppError, ConflictError } from '../../errors';
import { loadTraceGraph, type TraceQuery } from '../../services/traceGraphRepository';
import { calculateTraceForward } from '../../services/recallTrace';
import { TRACE_LIMITS, checkTraceSize } from '../trace/limits';
import type { OriginEvidence } from './model';

export type OriginPlot = OriginEvidence['plots'][number];
type Plot = OriginPlot;
export type OriginActivity = OriginEvidence['activities'][number];

type Activity = OriginActivity;
type PlotRow = { version: number; evidence: Plot };
type LotRow = { lot_id: string; activity: Activity; plot_id: string | null };

export function equalOriginRecords(left: unknown, right: unknown): boolean {
  function ordered(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(ordered);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, ordered(item)]),
    );
  }
  return JSON.stringify(ordered(left)) === JSON.stringify(ordered(right));
}

export async function staleOriginPlots(
  execute: TraceQuery,
  sellerId: string,
  versions: Record<string, number> | null,
) {
  if (!versions) return [];
  const ids = Object.keys(versions);
  const { rows } = await execute<{ external_id: string; version: number }>(
    'SELECT external_id,version FROM origin_plots WHERE seller_id=$1 AND external_id=ANY($2)',
    [sellerId, ids],
  );
  const current = new Map(rows.map((row) => [row.external_id, row.version]));
  return ids.filter((id) => current.get(id) !== versions[id]);
}

export async function registerPlot(
  client: PoolClient,
  sellerId: string,
  plot: Plot,
  previous?: Plot,
) {
  const {
    rows: [current],
  } = await client.query<PlotRow>(
    'SELECT version,evidence FROM origin_plots WHERE seller_id=$1 AND external_id=$2',
    [sellerId, plot.id],
  );
  if (!current) {
    await client.query(
      'INSERT INTO origin_plots(seller_id,external_id,evidence) VALUES($1,$2,$3)',
      [sellerId, plot.id, plot],
    );
    return 1;
  }
  if (equalOriginRecords(current.evidence, plot)) return current.version;
  if (!previous || !equalOriginRecords(current.evidence, previous))
    throw new ConflictError(
      `Plot ${plot.id} has newer shared evidence. Copy the current shared plot before submitting.`,
    );
  await client.query(
    'UPDATE origin_plots SET evidence=$3,version=version+1 WHERE seller_id=$1 AND external_id=$2',
    [sellerId, plot.id, plot],
  );
  return current.version + 1;
}

export async function recordActivity(
  client: PoolClient,
  sellerId: string,
  productCode: string,
  activity: Activity,
  lots: Map<string, string>,
) {
  const {
    rows: [current],
  } = await client.query<LotRow & { product_name: string }>(
    `SELECT ol.lot_id, ol.activity, ol.plot_id, ml.product_name FROM origin_lots ol
      JOIN material_lots ml ON ml.id=ol.lot_id WHERE ol.seller_id=$1 AND ol.external_id=$2`,
    [sellerId, activity.lotId],
  );
  const activityCode =
    activity.kind === 'process' ? (activity.productCode ?? productCode) : productCode;
  const physicalRecord = activity.kind === 'receipt' ? { ...activity, plotId: null } : activity;
  const plotId = activity.kind === 'receipt' ? activity.plotId : null;
  if (current) {
    if (
      !equalOriginRecords(
        current.activity,
        activity.kind === 'process' &&
          current.activity.kind === 'process' &&
          !current.activity.productCode
          ? { ...physicalRecord, productCode: undefined }
          : physicalRecord,
      ) ||
      (activity.kind === 'process' && current.product_name !== `Origin evidence ${activityCode}`)
    )
      throw new ConflictError(
        `Lot ${activity.lotId} already has different physical records. Use the original event data.`,
      );
    if (current.plot_id && current.plot_id !== plotId)
      throw new ConflictError(
        `Lot ${activity.lotId} already has a confirmed source identity in the shared ledger.`,
      );
    if (!current.plot_id && plotId) {
      await client.query('UPDATE origin_lots SET plot_id=$2 WHERE lot_id=$1', [
        current.lot_id,
        plotId,
      ]);
    }
    lots.set(activity.lotId, current.lot_id);
    return;
  }

  if (activity.kind === 'receipt') {
    const { rowCount } = await client.query(
      'SELECT 1 FROM origin_lots WHERE seller_id=$1 AND receipt_reference=$2',
      [sellerId, activity.reference],
    );
    if (rowCount)
      throw new ConflictError(`Receipt ${activity.reference} already belongs to another lot.`);
  }

  const {
    rows: [{ id }],
  } = await client.query<{ id: string }>(
    `INSERT INTO material_lots(lot_code,lot_type,product_name,quantity_kg,owner_organization_id,produced_at)
      VALUES('ORIGIN-'||$4||'-'||gen_random_uuid(),'production',$1,$2,$3,NOW()) RETURNING id`,
    [`Origin evidence ${activityCode}`, activity.grams / 1000, sellerId, activity.lotId],
  );
  await client.query(
    'INSERT INTO origin_lots(seller_id,external_id,lot_id,activity,plot_id,receipt_reference) VALUES($1,$2,$3,$4,$5,$6)',
    [
      sellerId,
      activity.lotId,
      id,
      physicalRecord,
      plotId,
      activity.kind === 'receipt' ? activity.reference : null,
    ],
  );
  lots.set(activity.lotId, id);
  if (activity.kind === 'process') {
    const inputs = sumAllocations(activity.inputs, lots);
    const {
      rows: [{ id: eventId }],
    } = await client.query<{ id: string }>(
      `INSERT INTO transformation_events(event_code,event_type,facility_organization_id,occurred_at)
       VALUES('ORIGIN-'||gen_random_uuid(),$2,$1,NOW()) RETURNING id`,
      [sellerId, activity.eventType ?? 'process'],
    );
    await client.query(
      `INSERT INTO lot_genealogy_edges(transformation_event_id,source_lot_id,destination_lot_id,allocated_input_kg)
       SELECT $1,source_id,$2,grams/1000.0 FROM unnest($3::uuid[],$4::bigint[]) AS inputs(source_id,grams)`,
      [eventId, id, [...inputs.keys()], [...inputs.values()]],
    );
  }
}

function sumAllocations(entries: OriginEvidence['allocations'], lots: Map<string, string>) {
  const sums = new Map<string, number>();
  for (const entry of entries) {
    const id = lots.get(entry.lotId)!;
    sums.set(id, (sums.get(id) ?? 0) + entry.grams);
  }
  return sums;
}

export async function registerSharedLineage(
  client: PoolClient,
  sellerId: string,
  shipmentId: string,
  evidence: OriginEvidence,
  contributingPlotIds: string[],
  previous?: OriginEvidence,
) {
  const plots = new Map(evidence.plots.map((plot) => [plot.id, plot]));
  const previousPlots = new Map(previous?.plots.map((plot) => [plot.id, plot]));
  const versions = new Map<string, number>();
  for (const plot of plots.values())
    versions.set(plot.id, await registerPlot(client, sellerId, plot, previousPlots.get(plot.id)));

  const lots = new Map<string, string>();
  for (const activity of evidence.activities)
    await recordActivity(client, sellerId, evidence.productCode, activity, lots);

  const allocations = sumAllocations(evidence.allocations, lots);
  const { rows: dispatched } = await client.query<{ lot_id: string; grams: string }>(
    'SELECT lot_id,grams FROM shipment_origin_allocations WHERE shipment_id=$1 AND dispatched_at IS NOT NULL',
    [shipmentId],
  );
  if (
    dispatched.length &&
    (dispatched.length !== allocations.size ||
      dispatched.some((row) => allocations.get(row.lot_id) !== Number(row.grams)))
  )
    throw new ConflictError('A dispatched shipment cannot change its physical lot allocations.');
  if (!dispatched.length) {
    await client.query('DELETE FROM shipment_origin_allocations WHERE shipment_id=$1', [
      shipmentId,
    ]);
    await client.query(
      `INSERT INTO shipment_origin_allocations(shipment_id,lot_id,grams)
      SELECT $1,lot_id,grams FROM unnest($2::uuid[],$3::bigint[]) AS allocated(lot_id,grams)`,
      [shipmentId, [...allocations.keys()], [...allocations.values()]],
    );
  }
  const {
    rows: [overallocated],
  } = await client.query<{ external_id: string }>(
    `SELECT ol.external_id FROM origin_lots ol JOIN material_lots ml ON ml.id=ol.lot_id
      WHERE ol.lot_id=ANY($1::uuid[]) AND ml.quantity_kg*1000 <
       COALESCE((SELECT SUM(edge.allocated_input_kg*1000) FROM lot_genealogy_edges edge
                 WHERE edge.source_lot_id=ol.lot_id),0) +
       COALESCE((SELECT SUM(a.grams) FROM shipment_origin_allocations a JOIN shipments sh ON sh.id=a.shipment_id
                 JOIN sales_contracts c ON c.id=sh.contract_id
                 WHERE a.lot_id=ol.lot_id AND a.dispatched_at IS NULL AND c.status<>'cancelled'),0)
      LIMIT 1`,
    [[...lots.values()]],
  );
  if (overallocated)
    throw new ConflictError(
      `Lot ${overallocated.external_id} has insufficient stock after other shipment reservations and processing.`,
    );
  return Object.fromEntries(contributingPlotIds.map((id) => [id, versions.get(id)!]));
}

export async function assertOriginLotsNotRecalled(client: PoolClient, shipmentId: string) {
  const { rows } = await client.query(
    `WITH RECURSIVE ancestry(id) AS (
      SELECT lot_id FROM shipment_origin_allocations WHERE shipment_id=$1
      UNION
      SELECT edge.source_lot_id FROM lot_genealogy_edges edge JOIN ancestry ON ancestry.id=edge.destination_lot_id
    )
    SELECT 1 FROM ancestry JOIN recall_safety_holds hold ON hold.entity_type='lot'
      AND hold.entity_id=ancestry.id AND hold.released_at IS NULL
    UNION ALL
    SELECT 1 FROM ancestry JOIN origin_lots lot ON lot.lot_id=ancestry.id
      JOIN recall_origin_plots held ON held.seller_id=lot.seller_id AND held.plot_id=lot.plot_id
      JOIN recall_notices notice ON notice.id=held.recall_id AND notice.status='active'
    LIMIT 1`,
    [shipmentId],
  );
  if (rows.length)
    throw new AppError('A shipment source lot is on a recall safety hold.', 409, 'ACTIVE_RECALL');
}

export async function recordOriginDispatch(
  client: PoolClient,
  shipmentId: string,
  buyerId: string,
) {
  const { rows } = await client.query<{
    lot_id: string;
    grams: string;
    dispatched_at: Date;
    owner_organization_id: string;
    product_name: string;
  }>(
    `WITH shipped AS (
      UPDATE shipment_origin_allocations SET dispatched_at=NOW()
      WHERE shipment_id=$1 AND dispatched_at IS NULL RETURNING lot_id,grams,dispatched_at
    )
    SELECT shipped.*,ml.owner_organization_id,ml.product_name FROM shipped
    JOIN material_lots ml ON ml.id=shipped.lot_id`,
    [shipmentId],
  );
  for (const row of rows) {
    const reference = `ORIGIN-SHIP-${shipmentId}-${row.lot_id}`;
    const {
      rows: [{ id: packageId }],
    } = await client.query<{ id: string }>(
      `INSERT INTO material_lots(lot_code,lot_type,product_name,quantity_kg,owner_organization_id,status,produced_at)
       VALUES($1,'packaging',$2,$3::bigint/1000.0,$4,'distributed',$5) RETURNING id`,
      [reference, row.product_name, row.grams, row.owner_organization_id, row.dispatched_at],
    );
    const {
      rows: [{ id: eventId }],
    } = await client.query<{ id: string }>(
      `INSERT INTO transformation_events(event_code,event_type,facility_organization_id,occurred_at)
       VALUES($1,'package',$2,$3) RETURNING id`,
      [reference, row.owner_organization_id, row.dispatched_at],
    );
    await client.query(
      `INSERT INTO lot_genealogy_edges(transformation_event_id,source_lot_id,destination_lot_id,allocated_input_kg)
       VALUES($1,$2,$3,$4::bigint/1000.0)`,
      [eventId, row.lot_id, packageId, row.grams],
    );
    await client.query(
      `INSERT INTO lot_distributions(lot_id,shipment_id,recipient_organization_id,quantity_kg,distribution_reference,dispatched_at)
       VALUES($1,$2,$3,$4::bigint/1000.0,$5,$6)`,
      [packageId, shipmentId, buyerId, row.grams, reference, row.dispatched_at],
    );
  }
  return rows.length > 0;
}

export async function plotImpact(execute: TraceQuery, sellerId: string, plotId: string) {
  const { rows: seeds } = await execute<{ lotId: string }>(
    `SELECT lot_id AS "lotId" FROM origin_lots WHERE seller_id=$1 AND plot_id=$2
      ORDER BY lot_id LIMIT $3`,
    [sellerId, plotId, TRACE_LIMITS.seeds + 1],
  );
  checkTraceSize(seeds.length, TRACE_LIMITS.seeds, 'SEEDS_LIMIT');
  if (!seeds.length) return null;
  const graph = await loadTraceGraph(
    execute,
    seeds.map(({ lotId }) => lotId),
  );
  const impact = calculateTraceForward(graph, seeds);
  const ids = impact.impactedLots.map(({ id }) => id);
  const { rows: shipments } = await execute<{
    shipmentId: string;
    contractId: string;
    recipient: string;
    quantityKg: string;
    dispatched: boolean;
  }>(
    `SELECT sh.id AS "shipmentId", c.id AS "contractId", buyer.name AS recipient,
       (SUM(a.grams)/1000.0)::numeric(14,3) AS "quantityKg",
       BOOL_OR(a.dispatched_at IS NOT NULL) AS dispatched
     FROM shipment_origin_allocations a JOIN shipments sh ON sh.id=a.shipment_id
     JOIN sales_contracts c ON c.id=sh.contract_id JOIN organizations buyer ON buyer.id=c.buyer_organization_id
     WHERE c.seller_organization_id=$1 AND a.lot_id=ANY($2::uuid[])
       AND (a.dispatched_at IS NOT NULL OR c.status<>'cancelled')
     GROUP BY sh.id,c.id,buyer.name ORDER BY sh.id LIMIT $3`,
    [sellerId, ids, TRACE_LIMITS.distributions + 1],
  );
  checkTraceSize(shipments.length, TRACE_LIMITS.distributions, 'DISTRIBUTIONS_LIMIT');
  const {
    rows: [stock],
  } = await execute<{ remaining: string; reserved: string }>(
    `SELECT COALESCE(SUM(ml.quantity_kg
          - COALESCE((SELECT SUM(e.allocated_input_kg) FROM lot_genealogy_edges e WHERE e.source_lot_id=ml.id),0)
          - COALESCE((SELECT SUM(d.quantity_kg) FROM lot_distributions d
             WHERE d.lot_id=ml.id),0)),0)::numeric(14,3) AS remaining,
       COALESCE((SELECT SUM(a.grams)/1000.0 FROM shipment_origin_allocations a JOIN shipments sh ON sh.id=a.shipment_id
         JOIN sales_contracts c ON c.id=sh.contract_id
         WHERE a.lot_id=ANY($1::uuid[]) AND a.dispatched_at IS NULL AND c.status<>'cancelled'),0)::numeric(14,3) AS reserved
     FROM material_lots ml WHERE ml.id=ANY($1::uuid[])`,
    [ids],
  );
  return { plotId, receiptLotIds: seeds.map(({ lotId }) => lotId), shipments, stock };
}
