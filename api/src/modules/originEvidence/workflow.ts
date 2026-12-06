import { shipmentProductionEvidence } from '../production/workflow';
import type { Request, Response, NextFunction } from 'express';
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { getClient, query } from '../../db';
import { ConflictError, ForbiddenError, NotFoundError } from '../../errors';
import { recordTradeAudit } from '../trading/transaction';
import { lockRecallBoundary } from '../recall/safety';
import { withTraceRead } from '../../services/traceGraphRepository';
import { equalOriginRecords, plotImpact, registerSharedLineage, staleOriginPlots } from './lineage';
import { milestoneOrder } from '../transport/responsibilities';
import { assessOriginEvidence, evidenceSchema, type OriginEvidence } from './model';

const version = z.number().int().nonnegative().max(2147483646);
const submitSchema = z.object({ baseRevision: version, evidence: evidenceSchema });
const reviewSchema = z.object({
  revision: version.positive(),
  decision: z.enum(['accepted', 'changes_requested']),
  note: z.string().trim().min(1).max(2000),
});
type Revision = {
  revision: number;
  evidence: OriginEvidence;
  plot_versions: Record<string, number> | null;
  assessment: ReturnType<typeof assessOriginEvidence>;
  submitted_at: Date;
  reviewed_at: Date | null;
  decision: 'accepted' | 'changes_requested' | null;
  review_note: string | null;
};

function latest(
  shipmentId: string,
  execute: (sql: string, parameters: unknown[]) => Promise<{ rows: Revision[] }> = query<Revision>,
) {
  return execute(
    `SELECT revision,evidence,assessment,plot_versions,submitted_at,reviewed_at,decision,review_note
     FROM shipment_origin_evidence WHERE shipment_id=$1 ORDER BY revision DESC LIMIT 1`,
    [shipmentId],
  );
}

export async function originEvidenceAllowsDispatch(
  client: PoolClient,
  shipmentId: string,
  sellerId: string,
) {
  const {
    rows: [revision],
  } = await latest(shipmentId, client.query.bind(client));
  if (!revision) {
    const { rowCount } = await client.query(
      `SELECT 1 FROM shipments sh JOIN sales_contracts c ON c.id=sh.contract_id
       JOIN batch_holdings h ON h.id=c.holding_id JOIN material_lots ml ON ml.batch_id=h.batch_id
       JOIN origin_lots origin ON origin.lot_id=ml.id WHERE sh.id=$1 AND origin.seller_id=c.seller_organization_id AND origin.activity->>'kind'='process'`,
      [shipmentId],
    );
    return !rowCount;
  }
  return (
    revision.plot_versions !== null &&
    revision.decision === 'accepted' &&
    revision.assessment.blockers.length === 0 &&
    !(await staleOriginPlots(client.query.bind(client), sellerId, revision.plot_versions)).length
  );
}

type Shipment = {
  seller_organization_id: string;
  buyer_organization_id: string;
  quantity_kg: string;
  batch_id: string | null;
  current_milestone: (typeof milestoneOrder)[number];
  status: string;
};

async function scopedShipment(id: string, organizationId: string, client?: PoolClient) {
  const execute = client ? client.query.bind(client) : query;
  const {
    rows: [shipment],
  } = await execute<Shipment>(
    `SELECT c.seller_organization_id,c.buyer_organization_id,c.quantity_kg,
      sh.current_milestone,c.status,h.batch_id
     FROM shipments sh JOIN sales_contracts c ON c.id=sh.contract_id
     LEFT JOIN batch_holdings h ON h.id=c.holding_id
     WHERE sh.id=$1 AND $2::uuid IN (c.seller_organization_id,c.buyer_organization_id)
     ${client ? 'FOR UPDATE OF sh' : ''}`,
    [id, organizationId],
  );
  if (!shipment) throw new NotFoundError('Shipment');
  return shipment;
}

function downloads(row: Revision) {
  const contributingPlots = new Set(row.assessment.plotIds);
  const geolocation = {
    type: 'FeatureCollection',
    features: row.evidence.plots
      .filter((plot) => contributingPlots.has(plot.id) && plot.geometry)
      .map((plot) => ({
        type: 'Feature',
        geometry: plot.geometry,
        properties: { plotId: plot.id },
      })),
  };
  return {
    geolocation,
    evidenceSha256: createHash('sha256').update(JSON.stringify(row.evidence)).digest('hex'),
  };
}

export async function getOriginEvidence(req: Request, res: Response, next: NextFunction) {
  try {
    const id = String(req.params.id);
    const actor = req.user!;
    const org = actor.organizationId;
    const canWrite =
      actor.permissions.includes('*') || actor.permissions.includes('shipment.update');
    const shipment = await scopedShipment(id, org);
    const {
      rows: [current],
    } = await latest(id);
    const history = await query(
      `SELECT revision,submitted_at,reviewed_at,decision,review_note
       FROM shipment_origin_evidence WHERE shipment_id=$1 ORDER BY revision DESC LIMIT 25`,
      [id],
    );
    const { rows: sharedPlots } = current
      ? await query(
          'SELECT evidence FROM origin_plots WHERE seller_id=$1 AND external_id=ANY($2)',
          [shipment.seller_organization_id, current.evidence.plots.map((plot) => plot.id)],
        )
      : { rows: [] };
    const stalePlots = current?.plot_versions
      ? await staleOriginPlots(query, shipment.seller_organization_id, current.plot_versions)
      : [];
    const preparedEvidence =
      org === shipment.seller_organization_id && canWrite
        ? await shipmentProductionEvidence(query, id, org)
        : null;
    res.set('Cache-Control', 'private, no-store').json({
      shipmentId: id,
      contractTrace: shipment.batch_id
        ? {
            batchId: shipment.batch_id,
            quantityKg: Number(shipment.quantity_kg),
          }
        : null,
      canSubmit:
        canWrite &&
        shipment.seller_organization_id === org &&
        shipment.status !== 'cancelled' &&
        (milestoneOrder.indexOf(shipment.current_milestone) < milestoneOrder.indexOf('picked_up') ||
          (!!current?.plot_versions &&
            milestoneOrder.indexOf(shipment.current_milestone) <
              milestoneOrder.indexOf('departed'))),
      canReview:
        canWrite && shipment.buyer_organization_id === org && shipment.status !== 'cancelled',
      canViewImpact:
        org === shipment.seller_organization_id &&
        (actor.permissions.includes('*') || actor.permissions.includes('batch.read')),
      stalePlots,
      preparedEvidence,
      sharedPlots:
        org === shipment.seller_organization_id ? sharedPlots.map((plot) => plot.evidence) : [],
      current: current ? { ...current, ...downloads(current) } : null,
      history: history.rows,
    });
  } catch (error) {
    next(error);
  }
}

async function mutate(
  req: Request,
  id: string,
  action: (client: PoolClient, shipment: Shipment, current: Revision | undefined) => Promise<void>,
) {
  const client = await getClient();
  try {
    await client.query('BEGIN');
    await lockRecallBoundary(client);
    const shipment = await scopedShipment(id, req.user!.organizationId, client);
    if (shipment.status === 'cancelled')
      throw new ConflictError('This shipment has been cancelled.');
    const {
      rows: [current],
    } = await latest(id, client.query.bind(client));
    await action(client, shipment, current);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function submitOriginEvidence(req: Request, res: Response, next: NextFunction) {
  try {
    const id = String(req.params.id);
    const { baseRevision, evidence } = submitSchema.parse(req.body);
    await mutate(req, id, async (client, shipment, current) => {
      if (shipment.seller_organization_id !== req.user!.organizationId)
        throw new ForbiddenError('Only the supplier can submit shipment origin evidence.');
      const position = milestoneOrder.indexOf(shipment.current_milestone);
      if (
        position >= milestoneOrder.indexOf('departed') ||
        (position >= milestoneOrder.indexOf('picked_up') && !current?.plot_versions)
      )
        throw new ConflictError(
          'New origin records must be enrolled before physical dispatch, and revisions close after departure.',
        );
      if ((current?.revision ?? 0) !== baseRevision)
        throw new ConflictError('Evidence has changed. Reload before submitting.');
      const prepared = await shipmentProductionEvidence(
        client.query.bind(client),
        id,
        shipment.seller_organization_id,
      );
      if (prepared) {
        if (
          prepared.productCode !== evidence.productCode ||
          !equalOriginRecords(prepared.finishedProduct, evidence.finishedProduct) ||
          prepared.productionPeriod !== evidence.productionPeriod ||
          !equalOriginRecords(prepared.activities, evidence.activities) ||
          !equalOriginRecords(prepared.allocations, evidence.allocations) ||
          !equalOriginRecords(
            prepared.plots.map(({ id }) => id).sort(),
            evidence.plots.map(({ id }) => id).sort(),
          )
        )
          throw new ConflictError(
            'Shipment movements and quantities must match recorded production.',
          );
      } else {
        if (
          evidence.finishedProduct ||
          evidence.activities.some((event) => event.kind === 'receipt' && event.supplierIntake)
        )
          throw new ConflictError(
            'Finished product and supplier intake evidence must come from recorded production.',
          );
        const { rowCount } = await client.query(
          `SELECT 1 FROM origin_lots origin JOIN material_lots ml ON ml.id=origin.lot_id
           WHERE origin.seller_id=$1 AND origin.external_id=ANY($2) AND ml.batch_id IS NOT NULL LIMIT 1`,
          [shipment.seller_organization_id, evidence.activities.map(({ lotId }) => lotId)],
        );
        if (rowCount)
          throw new ConflictError('Choose the matching processed batch for this shipment.');
      }
      const assessment = assessOriginEvidence(
        evidence,
        Math.round(Number(shipment.quantity_kg) * 1000),
      );
      const versions = await registerSharedLineage(
        client,
        shipment.seller_organization_id,
        id,
        evidence,
        assessment.plotIds,
        current?.evidence ?? prepared ?? undefined,
      );
      await client.query(
        `INSERT INTO shipment_origin_evidence
         (shipment_id,revision,evidence,assessment,submitted_by,plot_versions) VALUES ($1,$2,$3,$4,$5,$6)`,
        [id, baseRevision + 1, evidence, assessment, req.user!.id, versions],
      );
      await recordTradeAudit(client, req.user!, 'shipment.origin_evidence.submit', 'shipment', id, {
        revision: baseRevision + 1,
        blockerCount: assessment.blockers.length,
      });
    });
    res.status(201).json({ revision: baseRevision + 1 });
  } catch (error) {
    next(error);
  }
}

export async function reviewOriginEvidence(req: Request, res: Response, next: NextFunction) {
  try {
    const id = String(req.params.id);
    const { revision, decision, note } = reviewSchema.parse(req.body);
    await mutate(req, id, async (client, shipment, current) => {
      if (shipment.buyer_organization_id !== req.user!.organizationId)
        throw new ForbiddenError('Only the buyer can review shipment origin evidence.');
      if (current?.revision !== revision || current.decision)
        throw new ConflictError('The current revision has changed or already been reviewed.');
      if (
        decision === 'accepted' &&
        (!current.plot_versions ||
          (
            await staleOriginPlots(
              client.query.bind(client),
              shipment.seller_organization_id,
              current.plot_versions,
            )
          ).length)
      )
        throw new ConflictError(
          'The supplier must submit a revision using the current shared plot records.',
        );
      if (decision === 'accepted' && current.assessment.blockers.length)
        throw new ConflictError('Resolve shipment origin blockers before accepting the evidence.');
      await client.query(
        `UPDATE shipment_origin_evidence SET decision=$3,review_note=$4,reviewed_by=$5,reviewed_at=NOW()
         WHERE shipment_id=$1 AND revision=$2`,
        [id, revision, decision, note, req.user!.id],
      );
      await recordTradeAudit(client, req.user!, 'shipment.origin_evidence.review', 'shipment', id, {
        revision,
        decision,
      });
    });
    res.json({ revision, decision });
  } catch (error) {
    next(error);
  }
}

export async function getPlotImpact(req: Request, res: Response, next: NextFunction) {
  try {
    const id = String(req.params.id);
    const plotId = z.string().trim().min(1).max(100).parse(req.query.plotId);
    const sellerId = req.user!.organizationId;
    const shipment = await scopedShipment(id, sellerId);
    if (sellerId !== shipment.seller_organization_id) throw new NotFoundError('Plot');
    const result = await withTraceRead((execute) => plotImpact(execute, sellerId, plotId));
    if (!result) throw new NotFoundError('Plot');
    res.set('Cache-Control', 'private, no-store').json(result);
  } catch (error) {
    next(error);
  }
}
