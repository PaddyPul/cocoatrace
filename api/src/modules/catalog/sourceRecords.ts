import { freeHoldingKgSql } from '../../services/holdingStockSql';
import { activeBatchRecallSql } from '../recall/safety';
import { Request, Response } from 'express';
import { AppError, ValidationError } from '../../errors';
import { Actor, hasExplicitPermission } from '../../services/resourcePolicy';
import { loadBatchTrust, legacyOrganicStatus } from '../trust/assessment';
import { Execute, flag, literal, pageResult, parsePage, text, withCatalogRead } from './paging';

// Keep the list boundary: ownership, cooperative and certifier relationships.
const farmFrom = `FROM farms f JOIN organizations o ON o.id=f.farmer_organization_id`;
const farmVisible = `($2::boolean OR f.farmer_organization_id=$1::uuid OR f.cooperative_organization_id=$1::uuid
  OR EXISTS(SELECT 1 FROM organic_certificates c WHERE c.farm_id=f.id AND c.certifier_organization_id=$1::uuid))`;
export const batchFrom = `FROM harvest_batches b LEFT JOIN farms f ON f.id=b.farm_id JOIN organizations o ON o.id=b.current_holder_id`;
export const batchVisible = `($2::boolean OR b.current_holder_id=$1::uuid OR f.farmer_organization_id=$1::uuid OR f.cooperative_organization_id=$1::uuid
  OR EXISTS(SELECT 1 FROM batch_holdings h WHERE h.batch_id=b.id AND h.holder_organization_id=$1::uuid)
  OR EXISTS(SELECT 1 FROM batch_attestations a WHERE a.batch_id=b.id AND a.certifier_organization_id=$1::uuid)
  OR EXISTS(SELECT 1 FROM batch_holdings h JOIN sales_contracts c ON c.holding_id=h.id WHERE h.batch_id=b.id AND (c.seller_organization_id=$1::uuid OR c.buyer_organization_id=$1::uuid)))`;
const farmSelect = 'SELECT f.*,o.name AS farmer_org_name';
const recordedActivity = `COALESCE(
  (SELECT CASE WHEN ol.activity->>'kind'='process' THEN ol.activity->>'eventType'
    WHEN ol.activity->'supplierIntake' IS NOT NULL THEN 'intake' END
   FROM origin_lots ol WHERE ol.external_id=b.id::text AND ol.seller_id=b.current_holder_id
   ORDER BY ol.lot_id LIMIT 1),
  CASE WHEN b.farm_id IS NOT NULL THEN 'harvest' ELSE 'unknown' END)`;
const batchSelect = `SELECT b.*,f.name AS farm_name,f.region,f.country,o.name AS holder_name,
  ${recordedActivity} AS activity,
  (SELECT ol.activity->>'reference' FROM origin_lots ol
   WHERE ol.external_id=b.id::text AND ol.seller_id=b.current_holder_id AND ol.activity->>'kind'='process'
   ORDER BY ol.lot_id LIMIT 1) AS production_reference,
  ARRAY(SELECT p.plot_code FROM farm_plots p WHERE p.farm_id=b.farm_id AND p.id=ANY(b.plot_ids)
    ORDER BY p.plot_code) AS plot_codes,
  (SELECT COALESCE(SUM(h.quantity_kg),0) FROM batch_holdings h
   WHERE h.batch_id=b.id AND h.holder_organization_id=$1::uuid AND h.status='available') AS held_available_kg,
  CASE
    WHEN NOT EXISTS (SELECT 1 FROM batch_holdings h WHERE h.batch_id=b.id
      AND h.holder_organization_id=$1::uuid AND h.status='available') THEN 'no_stock'
    WHEN ${activeBatchRecallSql('b.id')} THEN 'recalled'
    WHEN EXISTS (SELECT 1 FROM finished_batch_releases r WHERE r.batch_id=b.id
      AND r.released_at IS NULL) THEN 'needs_release'
    WHEN NOT EXISTS (SELECT 1 FROM material_lots ml WHERE ml.batch_id=b.id
      AND ml.owner_organization_id=$1::uuid AND (
        EXISTS (SELECT 1 FROM origin_lots ol WHERE ol.lot_id=ml.id AND ol.seller_id=$1::uuid)
        OR (cardinality(b.plot_ids)=1 AND EXISTS (
          SELECT 1 FROM farm_plots p WHERE p.id=b.plot_ids[1] AND p.farm_id=b.farm_id
        ))
      )) THEN 'needs_source'
    WHEN NOT EXISTS (SELECT 1 FROM batch_holdings h WHERE h.batch_id=b.id
      AND h.holder_organization_id=$1::uuid AND h.status='available'
      AND (${freeHoldingKgSql})>0) THEN 'committed'
    ELSE 'ready'
  END AS production_readiness`;
// Exact option lookup shares the list boundary, rather than the broader detail policy.
export async function sourceOptionById(
  execute: Execute,
  actor: Actor,
  resource: 'farm' | 'batch',
  id: string,
) {
  const farm = resource === 'farm';
  return (
    await execute(
      `SELECT ${farm ? 'f.id,f.name' : 'b.id,b.crop'} ${farm ? farmFrom : batchFrom}
      WHERE ${farm ? farmVisible : batchVisible} AND ${farm ? 'f' : 'b'}.id=$3::uuid`,
      [
        actor.organizationId,
        hasExplicitPermission(actor, farm ? 'farm.read.all' : 'batch.read.all'),
        id,
      ],
    )
  ).rows[0];
}
async function enrich(execute: Execute, rows: Record<string, unknown>[]) {
  const trust = await loadBatchTrust(
    rows.map((row) => String(row.id)),
    execute,
    true,
  );
  return rows.map((row) => ({
    ...row,
    recorded_organic_claim_status: row.organic_claim_status,
    organic_claim_status: legacyOrganicStatus(trust.get(String(row.id))!),
    trust: trust.get(String(row.id)),
  }));
}
export async function farmPage(
  execute: Execute,
  actor: Actor,
  parameters: Record<string, unknown>,
) {
  const all = hasExplicitPermission(actor, 'farm.read.all'),
    owned = flag(parameters.owned, 'owned');
  const input = parsePage(parameters, ['farms', actor.organizationId, all, owned], ['owned']);
  const result = await execute(
    `${farmSelect} ${farmFrom} WHERE ${farmVisible}
    AND (NOT $3::boolean OR f.farmer_organization_id=$1::uuid)
    AND ($4::uuid IS NULL OR f.id>$4::uuid)
    AND ($5::text='' OR concat_ws(' ',f.id,f.name,f.region,f.country,f.district,f.official_traceability_id,o.name) ILIKE $6::text ESCAPE '\\')
    ORDER BY f.id LIMIT $7::int`,
    [
      actor.organizationId,
      all,
      owned,
      input.cursor?.id || null,
      input.search,
      literal(input.search),
      input.limit + 1,
    ],
  );
  return pageResult(result.rows, input);
}
export async function batchPage(
  execute: Execute,
  actor: Actor,
  parameters: Record<string, unknown>,
) {
  const all = hasExplicitPermission(actor, 'batch.read.all'),
    mine = flag(parameters.mine, 'mine');
  const farm = text(parameters.farm, 'farm identifier', 36);
  if (farm && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(farm))
    throw new ValidationError('Invalid farm identifier');
  const farmName = text(parameters.farmName, 'farm name', 80);
  const plot = text(parameters.plot, 'plot code', 80);
  const crop = text(parameters.crop, 'crop', 80);
  const sort = parameters.sort ?? 'id';
  const sortValue = sort === 'heaviest' || sort === 'lightest' ? 'quantity_kg' : 'harvest_date';
  const descending = sort === 'newest' || sort === 'heaviest';
  const direction = descending ? 'DESC' : 'ASC';
  const compare = descending ? '<' : '>';
  const sortKey =
    sortValue === 'quantity_kg' ? 'b.quantity_kg' : "(b.harvest_date - DATE '0001-01-01')";
  const position =
    sort !== 'id' ? `(${sortKey},b.id)${compare}($13::numeric,$4::uuid)` : 'b.id>$4::uuid';
  const cursorProjection =
    sort === 'id' || sortValue === 'quantity_kg' ? '' : `, ${sortKey} AS sort_day`;
  const order = sort !== 'id' ? `b.${sortValue} ${direction},b.id ${direction}` : 'b.id';
  const activity = text(parameters.activity, 'activity', 16);
  if (
    activity &&
    !['harvest', 'intake', 'process', 'blend', 'package', 'repack', 'unknown'].includes(activity)
  )
    throw new ValidationError('Invalid batch activity');
  const input = parsePage(
    parameters,
    ['batches', actor.organizationId, all, mine, farm, activity, farmName, plot, crop],
    ['mine', 'farm', 'activity', 'farmName', 'plot', 'crop'],
    ['id', 'newest', 'oldest', 'heaviest', 'lightest'],
  );
  const result = await execute(
    `${batchSelect}${cursorProjection} ${batchFrom} WHERE ${batchVisible}
    AND (NOT $3::boolean OR b.current_holder_id=$1::uuid)
    AND ($4::uuid IS NULL OR ${position})
    AND ($5::text='' OR concat_ws(' ',b.id,b.crop,f.name,b.source_name,o.name,b.grade) ILIKE $6::text ESCAPE '\\')
    AND ($7::uuid IS NULL OR b.farm_id=$7::uuid)
    AND ($9::text='' OR ${recordedActivity}=$9::text)
    AND ($10::text='%' OR f.name ILIKE $10::text ESCAPE '\\')
    AND ($11::text='%' OR EXISTS (SELECT 1 FROM farm_plots p WHERE p.farm_id=b.farm_id
      AND p.id=ANY(b.plot_ids) AND p.plot_code ILIKE $11::text ESCAPE '\\'))
    AND ($12::text='%' OR b.crop ILIKE $12::text ESCAPE '\\')
    ORDER BY ${order} LIMIT $8::int`,
    [
      actor.organizationId,
      all,
      mine,
      input.cursor?.id || null,
      input.search,
      literal(input.search),
      farm || null,
      input.limit + 1,
      activity,
      farmName ? literal(farmName) : '%',
      plot ? literal(plot) : '%',
      crop ? literal(crop) : '%',
      ...(sort === 'id' ? [] : [input.cursor?.key ?? null]),
    ],
  );
  const page = pageResult(
    result.rows,
    input,
    sort === 'id' ? '' : sortValue === 'quantity_kg' ? 'quantity_kg' : 'sort_day',
  );
  return {
    ...page,
    items: await enrich(
      execute,
      page.items.map(({ sort_day: _sortDay, ...row }) => row),
    ),
  };
}
export async function farmSummary(execute: Execute, actor: Actor) {
  return (
    await execute(
      `SELECT COUNT(*)::int AS count,COUNT(*) FILTER(WHERE f.farmer_organization_id=$1::uuid)::int AS owned_count ${farmFrom} WHERE ${farmVisible}`,
      [actor.organizationId, hasExplicitPermission(actor, 'farm.read.all')],
    )
  ).rows[0];
}
export async function legacySourceList(
  execute: Execute,
  actor: Actor,
  resource: 'farms' | 'batches',
) {
  const farm = resource === 'farms';
  const rows = (
    await execute(
      `${farm ? farmSelect : batchSelect} ${farm ? farmFrom : batchFrom} WHERE ${farm ? farmVisible : batchVisible}
    ORDER BY ${farm ? 'f.name,f.id' : 'b.harvest_date DESC,b.id'} LIMIT 1001`,
      [
        actor.organizationId,
        hasExplicitPermission(actor, farm ? 'farm.read.all' : 'batch.read.all'),
      ],
    )
  ).rows;
  if (rows.length > 1000)
    throw new AppError(
      'Source list exceeds the legacy limit. Use the paged source view.',
      422,
      'CATALOG_READ_LIMIT',
    );
  return farm ? rows : enrich(execute, rows);
}
export async function listFarmPage(req: Request, res: Response) {
  res.json(await withCatalogRead((execute) => farmPage(execute, req.user!, req.query)));
}
export async function listBatchPage(req: Request, res: Response) {
  res.json(await withCatalogRead((execute) => batchPage(execute, req.user!, req.query)));
}
export async function summarizeFarms(req: Request, res: Response) {
  res.json(await withCatalogRead((execute) => farmSummary(execute, req.user!)));
}
export async function summarizeBatches(req: Request, res: Response) {
  if (Object.keys(req.query).some((key) => key !== 'farm'))
    throw new ValidationError('Unknown batch summary parameter');
  const farm = text(req.query.farm, 'farm identifier', 36);
  if (farm && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(farm))
    throw new ValidationError('Invalid farm identifier');
  res.json(
    await withCatalogRead(
      async (execute) =>
        (
          await execute(
            `SELECT COUNT(*)::int AS count,COALESCE(SUM(b.quantity_kg),0)::text AS recorded_quantity_kg ${batchFrom} WHERE ${batchVisible} AND ($3::uuid IS NULL OR b.farm_id=$3::uuid)`,
            [
              req.user!.organizationId,
              hasExplicitPermission(req.user!, 'batch.read.all'),
              farm || null,
            ],
          )
        ).rows[0],
    ),
  );
}
