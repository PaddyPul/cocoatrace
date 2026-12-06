import { assertFinishedBatchReleased } from '../production/finishedProducts';
import type { AuditActor } from '../../services/auditWriter';
import { recordAudit } from '../../services/auditWriter';
import { ensureSourceMaterialLot } from '../../services/materialLot';
import { lockHoldingListings, pendingTransferQuantity } from '../../services/inventoryIntegrity';
import { recordTradeAudit } from '../trading/transaction';
import { lockRecallBoundary, assertBatchNotRecalled } from '../recall/safety';
import { BatchRepository, connectBatchWorkflow, ownsFarm, farmPlotCount } from './repository';
import type {
  BatchRow,
  DirectInventoryInput,
  HarvestInput,
  ListingInput,
  ListingRow,
} from './repository';

export class BatchWorkflowError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}
export async function publishBatchInventory(
  actor: AuditActor,
  batchId: string,
  input: ListingInput,
): Promise<ListingRow> {
  const client = await connectBatchWorkflow();
  const repository = new BatchRepository(client);
  try {
    await client.query('BEGIN');
    await lockRecallBoundary(client);
    const batch = await repository.ownedBatch(batchId, actor.organizationId);
    if (!batch) throw new BatchWorkflowError(404, 'Batch not found or not yours');
    await assertBatchNotRecalled(client, batchId);
    await assertFinishedBatchReleased(client, batchId);
    // Keep the holding -> listings lock order; allocation locks the source only when no holding exists.
    let holding = await repository.bestHolding(batchId, actor.organizationId);
    if (!holding) {
      await repository.lockAllocation(batchId);
      const allocated = await repository.allocatedQuantity(batchId);
      const unallocatedGrams =
        Math.round(Number(batch.quantity_kg) * 1000) - Math.round(allocated * 1000);
      if (Math.round(input.quantityKg * 1000) > unallocatedGrams) {
        throw new BatchWorkflowError(
          409,
          'This batch has no unallocated stock available to publish',
          'INSUFFICIENT_INVENTORY',
        );
      }
      holding = await repository.createHolding(batchId, actor.organizationId, input.quantityKg);
    }
    await lockHoldingListings(client, holding.id);
    const reserved = await pendingTransferQuantity(client, holding.id);
    const listed = await repository.listedQuantity(holding.id);
    const remainingGrams =
      Math.round(Number(holding.quantity_kg) * 1000) -
      Math.round(reserved * 1000) -
      Math.round(listed * 1000);
    if (Math.round(input.quantityKg * 1000) > remainingGrams) {
      throw new BatchWorkflowError(
        409,
        `Only ${Math.max(0, remainingGrams) / 1000} kg remains available to publish`,
        'INSUFFICIENT_INVENTORY',
      );
    }
    const listing = await repository.createListing(actor.organizationId, holding.id, input);
    await recordTradeAudit(client, actor, 'listing.create', 'listing', listing.id);
    await client.query('COMMIT');
    return listing;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
export async function registerHarvestBatch(
  actor: AuditActor,
  input: HarvestInput,
): Promise<BatchRow & { holding_id: string }> {
  if (!(await ownsFarm(input.farmId, actor.organizationId))) {
    throw new BatchWorkflowError(400, 'Choose a farm managed by your organization');
  }
  if (
    input.plotIds?.length &&
    (await farmPlotCount(input.farmId, input.plotIds)) !== input.plotIds.length
  ) {
    throw new BatchWorkflowError(400, 'One or more plots do not belong to the selected farm');
  }
  const client = await connectBatchWorkflow();
  const repository = new BatchRepository(client);
  try {
    await client.query('BEGIN');
    await lockRecallBoundary(client);
    const batch = await repository.createHarvest(actor.organizationId, input);
    await ensureSourceMaterialLot(client, batch);
    const holding = await repository.createHarvestHolding(
      batch.id,
      actor.organizationId,
      input.quantityKg,
    );
    await recordAudit(client, actor, 'batch.create', 'harvest_batch', batch.id);
    await client.query('COMMIT');
    return { ...batch, holding_id: holding.id };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
export async function registerDirectInventory(
  actor: AuditActor,
  input: DirectInventoryInput,
): Promise<BatchRow & { holding_id: string }> {
  const client = await connectBatchWorkflow();
  const repository = new BatchRepository(client);
  try {
    await client.query('BEGIN');
    await lockRecallBoundary(client);
    const batch = await repository.createDirect(actor.organizationId, input);
    await ensureSourceMaterialLot(client, batch);
    const holding = await repository.createWarehouseHolding(batch.id, actor.organizationId, input);
    await recordAudit(client, actor, 'inventory.create_direct', 'harvest_batch', batch.id);
    await client.query('COMMIT');
    return { ...batch, holding_id: holding.id };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function correctUnusedHarvestWeight(
  actor: AuditActor,
  batchId: string,
  input: { quantityKg: number; expectedQuantityKg: number; reason: string },
) {
  const client = await connectBatchWorkflow();
  try {
    await client.query('BEGIN');
    await lockRecallBoundary(client);
    const {
      rows: [batch],
    } = await client.query(
      `SELECT b.quantity_kg,b.attestation_id,ml.id AS lot_id, ml.status
       FROM harvest_batches b JOIN material_lots ml ON ml.batch_id=b.id
       WHERE b.id=$1 AND b.current_holder_id=$2 AND ml.owner_organization_id=$2
         AND b.farm_id IS NOT NULL AND ml.lot_type='source'
       FOR UPDATE OF b,ml`,
      [batchId, actor.organizationId],
    );
    if (!batch) throw new BatchWorkflowError(404, 'Owned harvest batch not found.');
    if (Number(batch.quantity_kg) !== input.expectedQuantityKg)
      throw new BatchWorkflowError(
        409,
        'The harvest weight has changed. Reload the batch before correcting it.',
      );
    await assertBatchNotRecalled(client, batchId);
    const { rows: holdings } = await client.query(
      'SELECT id,holder_organization_id,status,quantity_kg FROM batch_holdings WHERE batch_id=$1 ORDER BY id FOR UPDATE',
      [batchId],
    );
    const [holding] = holdings;
    const {
      rows: [dependencies],
    } = await client.query<{ exists: boolean }>(
      `SELECT EXISTS(
        SELECT 1 FROM listings l JOIN batch_holdings h ON h.id=l.holding_id WHERE h.batch_id=$1
        UNION ALL SELECT 1 FROM custody_transfers t JOIN batch_holdings h ON h.id=t.holding_id WHERE h.batch_id=$1
        UNION ALL SELECT 1 FROM lot_genealogy_edges WHERE source_lot_id=$2 OR destination_lot_id=$2
        UNION ALL SELECT 1 FROM lot_distributions WHERE lot_id=$2
        UNION ALL SELECT 1 FROM origin_lots WHERE lot_id=$2
        UNION ALL SELECT 1 FROM recall_affected_lots WHERE lot_id=$2
        UNION ALL SELECT 1 FROM product_profiles WHERE batch_id=$1
       ) AS exists`,
      [batchId, batch.lot_id],
    );
    if (
      batch.attestation_id ||
      batch.status !== 'available' ||
      holdings.length !== 1 ||
      holding.holder_organization_id !== actor.organizationId ||
      holding.status !== 'available' ||
      Number(holding.quantity_kg) !== Number(batch.quantity_kg) ||
      dependencies.exists
    ) {
      throw new BatchWorkflowError(
        409,
        'This batch has downstream or reviewed records. Ask your workspace administrator to review a correction that preserves that history.',
      );
    }
    await client.query('UPDATE harvest_batches SET quantity_kg=$2 WHERE id=$1', [
      batchId,
      input.quantityKg,
    ]);
    await client.query('UPDATE batch_holdings SET quantity_kg=$2 WHERE id=$1', [
      holding.id,
      input.quantityKg,
    ]);
    await client.query('UPDATE material_lots SET quantity_kg=$2 WHERE id=$1', [
      batch.lot_id,
      input.quantityKg,
    ]);
    await recordAudit(client, actor, 'batch.weight.corrected', 'harvest_batch', batchId, {
      previousQuantityKg: Number(batch.quantity_kg),
      quantityKg: input.quantityKg,
      reason: input.reason,
    });
    await client.query('COMMIT');
    return { quantityKg: input.quantityKg };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
