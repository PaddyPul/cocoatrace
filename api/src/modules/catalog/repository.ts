import { activeBatchRecallSql } from '../recall/safety';
import { loadBatchTrust, legacyOrganicStatus } from '../trust/assessment';
import { AppError } from '../../errors';
import {
  Execute,
  PageInput,
  literal,
  normalizeCommodity,
  normalizedCommoditySql,
  pageResult,
} from './paging';

export const holdingFrom = `FROM batch_holdings h JOIN harvest_batches b ON b.id=h.batch_id LEFT JOIN farms f ON f.id=b.farm_id`;
const holdingProjection = (held: string) =>
  `SELECT h.*,${held} AS "activeRecall",b.crop,b.harvest_date,b.organic_claim_status,b.grade,b.source_mode,b.source_name,b.source_country,b.source_region,f.name AS farm_name`;
export const holdingSelect = holdingProjection(activeBatchRecallSql('h.batch_id'));
export const holdingPageSqlTag = '/* catalog:holdings-page */';
export const listingFrom = `FROM listings l JOIN organizations o ON o.id=l.seller_organization_id JOIN batch_holdings h ON h.id=l.holding_id JOIN harvest_batches b ON b.id=h.batch_id LEFT JOIN farms f ON f.id=b.farm_id`;
export const listingVisible = `l.active=TRUE AND (l.expires_at IS NULL OR l.expires_at>clock_timestamp()) AND l.available_quantity_kg>0 AND NOT ${activeBatchRecallSql('b.id')} AND h.status='available' AND h.holder_organization_id=l.seller_organization_id`;
const listingProjection = (held: string) =>
  `SELECT l.*,o.name AS seller_name,h.batch_id,b.crop,b.organic_claim_status,b.grade,b.harvest_date,b.moisture_percent,b.source_mode,b.source_name,b.source_country,b.source_region,${held} AS "activeRecall",f.name AS farm_name,f.region AS farm_region,f.country AS farm_country`;
export const listingSelect = listingProjection(activeBatchRecallSql('b.id'));

// This predicate mirrors assessBatchTrust's certificate branch, never legacy attested flags.
export const reviewedOrganicSql = `EXISTS (SELECT 1 FROM batch_attestations a
  JOIN organic_certificates c ON c.id=a.certificate_id JOIN users au ON au.id=a.certifier_user_id
  JOIN organizations co ON co.id=c.certifier_organization_id JOIN farms cf ON cf.id=b.farm_id
  WHERE a.id=b.attestation_id AND a.batch_id=b.id AND c.farm_id=b.farm_id
  AND c.farmer_organization_id=cf.farmer_organization_id AND a.certifier_organization_id=c.certifier_organization_id
  AND c.certifier_organization_id<>cf.farmer_organization_id AND au.organization_id=a.certifier_organization_id
  AND co.type='certifier' AND co.verification_status='verified' AND c.status='active'
  AND COALESCE(b.source_mode,'farm_traceable')<>'direct_inventory'
  AND c.valid_from<=b.harvest_date AND b.harvest_date<=c.valid_to
  AND c.valid_from<=(NOW() AT TIME ZONE 'UTC')::date AND (NOW() AT TIME ZONE 'UTC')::date<=c.valid_to AND a.attested_at<=NOW()
  AND EXISTS (SELECT 1 FROM unnest(c.crop_scope) AS scope(crop) WHERE lower(trim(scope.crop))=lower(trim(b.crop))))`;

async function decorate(execute: Execute, rows: Record<string, unknown>[]) {
  const trust = await loadBatchTrust(
    [...new Set(rows.map((row) => String(row.batch_id)))],
    execute,
    true,
  );
  return rows.map((row) => ({
    ...row,
    trust: trust.get(String(row.batch_id)),
    organic_claim_status: legacyOrganicStatus(trust.get(String(row.batch_id))!),
  }));
}
export async function holdingPage(
  execute: Execute,
  organizationId: string,
  input: PageInput,
  available: boolean,
) {
  const result = await execute(
    `${holdingPageSqlTag} WITH candidates AS MATERIALIZED (
      SELECT h.id,h.batch_id ${holdingFrom}
      WHERE h.holder_organization_id=$1 AND ($2::uuid IS NULL OR h.id>$2)
      AND (NOT $3::boolean OR (h.status='available' AND h.quantity_kg>0))
      AND ($4='' OR concat_ws(' ',h.id,h.batch_id,b.crop,f.name,b.source_name,h.warehouse_location,h.status) ILIKE $5 ESCAPE '\\')
    ), assessed AS MATERIALIZED (
      SELECT candidate_batches.batch_id,${activeBatchRecallSql('candidate_batches.batch_id')} AS held
      FROM (SELECT DISTINCT batch_id FROM candidates) candidate_batches
    ) ${holdingProjection('assessment.held')} ${holdingFrom}
      JOIN candidates candidate ON candidate.id=h.id JOIN assessed assessment ON assessment.batch_id=h.batch_id
      WHERE NOT $3::boolean OR NOT assessment.held
      ORDER BY h.id LIMIT $6`,
    [
      organizationId,
      input.cursor?.id || null,
      available,
      input.search,
      literal(input.search),
      input.limit + 1,
    ],
  );
  const page = pageResult(result.rows, input);
  return { ...page, items: await decorate(execute, page.items) };
}
export interface ListingFilters {
  mine: boolean;
  commodity: string;
  origin: string;
  minimum: string;
  organic: boolean;
  id: string;
  currency: string;
}
export async function listingPage(
  execute: Execute,
  organizationId: string,
  input: PageInput,
  filters: ListingFilters,
  requestId = '',
) {
  const request = requestId
    ? (
        await execute(
          `SELECT commodity, quantity_kg, origin_countries, quality_requirements,
                assurance_requirements, delivery_location, incoterm
           FROM sourcing_requests WHERE id=$1 AND buyer_organization_id=$2`,
          [requestId, organizationId],
        )
      ).rows[0]
    : undefined;
  if (requestId && !request) throw new AppError('Sourcing request not found', 404, 'NOT_FOUND');
  if (request) return matchListingPage(execute, input, filters, request);
  const key =
    input.sort === 'price'
      ? 'price_per_kg'
      : input.sort === 'quantity'
        ? 'available_quantity_kg'
        : '';
  const direction = input.sort === 'quantity' ? 'DESC' : 'ASC';
  const relation = direction === 'DESC' ? '<' : '>';
  const boundary = key
    ? `(l.${key},l.id) ${relation} ($2::numeric,$3::uuid)`
    : `(l.id>$3::uuid AND $2::numeric IS NULL)`;
  const result = await execute(
    `WITH candidates AS MATERIALIZED (
      SELECT l.id,h.batch_id ${listingFrom}
      WHERE l.active=TRUE AND ($4::boolean OR l.expires_at IS NULL OR l.expires_at>clock_timestamp()) AND l.available_quantity_kg>0 AND h.status='available' AND h.holder_organization_id=l.seller_organization_id
      AND (NOT $4::boolean OR l.seller_organization_id=$1::uuid) AND ($13::uuid IS NULL OR l.id=$13::uuid) AND ($14::text='' OR l.currency=$14::text)
      AND ($3::uuid IS NULL OR ${boundary})
      AND ($5::text='' OR concat_ws(' ',l.id,o.name,f.name,b.source_name,f.region,b.source_region,b.crop,b.grade) ILIKE $6::text ESCAPE '\\')
      AND ($7::text='' OR ${normalizedCommoditySql('b.crop')}=$7::text)
      AND ($8::text='' OR concat_ws(' ',f.region,b.source_region,l.origin_location) ILIKE $9::text ESCAPE '\\')
      AND l.available_quantity_kg >= $10::numeric
    ), assessed AS MATERIALIZED (
      SELECT b.id AS batch_id,${activeBatchRecallSql('b.id')} AS held,
        CASE WHEN $11::boolean THEN ${reviewedOrganicSql} ELSE FALSE END AS reviewed
      FROM harvest_batches b JOIN (SELECT DISTINCT batch_id FROM candidates) batch_keys ON batch_keys.batch_id=b.id
    )
    ${listingProjection('assessment.held')} ${listingFrom}
    JOIN candidates candidate ON candidate.id=l.id JOIN assessed assessment ON assessment.batch_id=b.id
    WHERE NOT assessment.held AND (NOT $11::boolean OR assessment.reviewed)
    ORDER BY ${key ? `l.${key} ${direction},` : ''}l.id ${direction} LIMIT $12::int`,
    [
      organizationId,
      input.cursor?.key || null,
      input.cursor?.id || null,
      filters.mine,
      input.search,
      literal(input.search),
      normalizeCommodity(filters.commodity),
      filters.origin,
      literal(filters.origin),
      filters.minimum,
      filters.organic,
      input.limit + 1,
      filters.id || null,
      filters.currency,
    ],
  );
  const page = pageResult(result.rows, input, key);
  return { ...page, items: await decorate(execute, page.items) };
}
async function matchListingPage(
  execute: Execute,
  input: PageInput,
  filters: ListingFilters,
  request: Record<string, unknown>,
) {
  const quality = request.quality_requirements as Record<string, unknown> | null;
  const assurance = request.assurance_requirements as Record<string, unknown> | null;
  const wantsOrganic = assurance?.organic === true;
  const wantsEuOrganic = assurance?.euOrganic === true;
  const hasOrganic = wantsEuOrganic
    ? reviewedOrganicSql.replace(
        "AND c.status='active'",
        "AND c.status='active' AND c.standard='EU_ORGANIC'",
      )
    : reviewedOrganicSql;
  const result = await execute(
    `WITH ranked AS (
       SELECT l.id,
         (40 + round(20 * LEAST(1, l.available_quantity_kg / NULLIF($1::numeric, 0)))
          + CASE WHEN NOT $2::boolean OR ${hasOrganic} THEN 10 ELSE 0 END
          + CASE WHEN cardinality($3::text[])=0 OR COALESCE(f.country,b.source_country)=ANY($3::text[]) THEN 10 ELSE 0 END
          + CASE WHEN l.incoterm=$4 OR $4=ANY(l.additional_incoterms) THEN 5 ELSE 0 END
          + CASE WHEN lower(trim(l.destination_location))=lower(trim($5::text)) THEN 5 ELSE 0 END
          + CASE WHEN $6::text='' OR lower(trim(b.grade))=lower(trim($6)) THEN 5 ELSE 0 END
          + CASE WHEN $7::numeric IS NULL OR b.moisture_percent <= $7 THEN 5 ELSE 0 END)::int AS match_score
       ${listingFrom}
       WHERE ${listingVisible}
         AND ${normalizedCommoditySql('b.crop')}=$8::text
         AND ($9::text='' OR concat_ws(' ',l.id,o.name,f.name,b.source_name,f.region,b.source_region,b.crop,b.grade) ILIKE $10 ESCAPE '\\')
         AND ($11::text='' OR concat_ws(' ',f.region,b.source_region,l.origin_location) ILIKE $12 ESCAPE '\\')
         AND l.available_quantity_kg >= $13::numeric
         AND ($14::text='' OR l.currency=$14)
         AND (NOT $15::boolean OR ${reviewedOrganicSql})
     ), page AS (
       SELECT id,match_score FROM ranked
       WHERE $16::uuid IS NULL OR (match_score,id)<($17::int,$16::uuid)
       ORDER BY match_score DESC,id DESC LIMIT $18::int
     )
     ${listingProjection('FALSE')},page.match_score ${listingFrom}
     JOIN page ON page.id=l.id ORDER BY page.match_score DESC,l.id DESC`,
    [
      request.quantity_kg,
      wantsOrganic || wantsEuOrganic,
      request.origin_countries,
      request.incoterm,
      request.delivery_location,
      typeof quality?.grade === 'string' ? quality.grade : '',
      typeof quality?.moistureMax === 'number' ? quality.moistureMax : null,
      normalizeCommodity(String(request.commodity)),
      input.search,
      literal(input.search),
      filters.origin,
      literal(filters.origin),
      filters.minimum,
      filters.currency,
      filters.organic,
      input.cursor?.id || null,
      input.cursor?.key || null,
      input.limit + 1,
    ],
  );
  const page = pageResult(result.rows, input, 'match_score');
  return { ...page, items: await decorate(execute, page.items) };
}
export async function holdingSummary(execute: Execute, organizationId: string) {
  const totals = await execute(
    `WITH stock AS MATERIALIZED (
      SELECT h.batch_id,COUNT(*)::int AS count,
        COUNT(*) FILTER (WHERE h.status='available')::int AS available_count,
        COALESCE(SUM(h.quantity_kg) FILTER (WHERE h.status='available'),0) AS available_kg
      FROM batch_holdings h JOIN harvest_batches b ON b.id=h.batch_id
      WHERE h.holder_organization_id=$1 GROUP BY h.batch_id
    ), assessed AS MATERIALIZED (
      SELECT stock.*,${activeBatchRecallSql('stock.batch_id')} AS held FROM stock
    )
    SELECT COALESCE(SUM(count),0)::int AS count,
      COALESCE(SUM(available_count) FILTER (WHERE NOT held),0)::int AS available_count,
      COALESCE(SUM(available_kg) FILTER (WHERE NOT held),0)::text AS available_kg
    FROM assessed`,
    [organizationId],
  );
  const commodities = await execute(
    `SELECT DISTINCT ${normalizedCommoditySql('b.crop')} AS commodity ${holdingFrom} WHERE h.holder_organization_id=$1 ORDER BY commodity LIMIT 101`,
    [organizationId],
  );
  if (commodities.rows.length > 100)
    throw new AppError('Inventory commodity summary exceeds its limit.', 422, 'CATALOG_READ_LIMIT');
  return { ...totals.rows[0], commodities: commodities.rows.map((row) => row.commodity) };
}
export async function listingSummary(execute: Execute, organizationId: string) {
  return (
    await execute(
      `WITH stock AS MATERIALIZED (
        SELECT h.batch_id,COUNT(*)::int AS count,
          SUM(l.available_quantity_kg) AS quantity_kg,
          COUNT(*) FILTER (WHERE l.seller_organization_id=$1)::int AS own_count
        ${listingFrom}
        WHERE l.active=TRUE AND (l.expires_at IS NULL OR l.expires_at>clock_timestamp()) AND l.available_quantity_kg>0 AND h.status='available'
          AND h.holder_organization_id=l.seller_organization_id
        GROUP BY h.batch_id
      ), assessed AS MATERIALIZED (
        SELECT stock.*,${activeBatchRecallSql('stock.batch_id')} AS held FROM stock
      )
      SELECT COALESCE(SUM(count),0)::int AS count,
        COALESCE(SUM(quantity_kg),0)::text AS quantity_kg,
        COALESCE(SUM(own_count),0)::int AS own_count
      FROM assessed WHERE NOT held`,
      [organizationId],
    )
  ).rows[0];
}

export async function legacyHoldingList(execute: Execute, organizationId: string) {
  const candidates = await execute(
    `SELECT h.id ${holdingFrom} WHERE h.holder_organization_id=$1
     ORDER BY h.created_at DESC,h.id DESC LIMIT 1001`,
    [organizationId],
  );
  if (candidates.rows.length > 1000)
    throw new AppError(
      'Inventory list exceeds the legacy limit. Use the paged inventory view.',
      422,
      'CATALOG_READ_LIMIT',
    );
  if (!candidates.rows.length) return [];
  return (
    await execute(
      `${holdingSelect} ${holdingFrom} WHERE h.holder_organization_id=$1 AND h.id=ANY($2::uuid[])
     ORDER BY h.created_at DESC,h.id DESC`,
      [organizationId, candidates.rows.map((row) => row.id)],
    )
  ).rows;
}

export async function legacyListingList(execute: Execute) {
  // Assess each distinct physical batch once before the legacy sentinel limit.
  // Thousands of listings from one batch must not repeat the recall graph query.
  const candidates = await execute(`WITH candidates AS MATERIALIZED (
    SELECT l.id,l.created_at,h.batch_id FROM listings l JOIN batch_holdings h ON h.id=l.holding_id
    WHERE l.active=TRUE AND (l.expires_at IS NULL OR l.expires_at>clock_timestamp()) AND h.status='available' AND h.holder_organization_id=l.seller_organization_id
  ), assessed AS MATERIALIZED (
    SELECT candidate_batches.batch_id,${activeBatchRecallSql('candidate_batches.batch_id')} AS held
    FROM (SELECT DISTINCT batch_id FROM candidates) candidate_batches
  ) SELECT candidate.id FROM candidates candidate JOIN assessed assessment ON assessment.batch_id=candidate.batch_id
    WHERE NOT assessment.held ORDER BY candidate.created_at DESC,candidate.id DESC LIMIT 1001`);
  if (candidates.rows.length > 1000)
    throw new AppError(
      'Marketplace list exceeds the legacy limit. Use paged supply search.',
      422,
      'CATALOG_READ_LIMIT',
    );
  if (!candidates.rows.length) return [];
  const selected = await execute(
    `${listingProjection('FALSE')} ${listingFrom} WHERE l.id=ANY($1::uuid[]) ORDER BY l.created_at DESC,l.id DESC`,
    [candidates.rows.map((row) => row.id)],
  );
  return decorate(execute, selected.rows);
}
