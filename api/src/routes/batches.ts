import { resourceIdParamsSchema } from '../validation';
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requirePermission } from '../middleware/auth';
import validate from '../middleware/validate';
import {
  createBatchSchema,
  createDirectInventorySchema,
  attestBatchSchema,
  pushToMarketplaceSchema,
} from '../validation';
import * as batchController from '../controllers/batchController';

import { listBatchPage, summarizeBatches } from '../modules/catalog/sourceRecords';

const router = Router();
router.get('/batches/summary', requireAuth, requirePermission('batch.read'), summarizeBatches);
router.get('/batches/page', requireAuth, requirePermission('batch.read'), listBatchPage);

router.get('/batches', requireAuth, requirePermission('batch.read'), batchController.listBatches);
router.get(
  '/batches/:id',
  requireAuth,
  requirePermission('batch.read'),
  validate(resourceIdParamsSchema, 'params'),
  batchController.getBatch,
);
router.post(
  '/batches',
  requireAuth,
  requirePermission('batch.create'),
  validate(createBatchSchema),
  batchController.createBatch,
);
router.post(
  '/inventory/direct',
  requireAuth,
  requirePermission('batch.create'),
  validate(createDirectInventorySchema),
  batchController.createDirectInventory,
);
router.post(
  '/batches/:id/attest',
  requireAuth,
  requirePermission('batch.attest'),
  validate(attestBatchSchema),
  batchController.attestBatch,
);
router.post(
  '/batches/:id/push-to-marketplace',
  requireAuth,
  requirePermission('batch.create'),
  validate(pushToMarketplaceSchema),
  batchController.pushToMarketplace,
);

const correctionWeight = z.number().positive().max(999999999.999).multipleOf(0.001);
router.post(
  '/batches/:id/weight-corrections',
  requireAuth,
  requirePermission('batch.create'),
  requirePermission('holding.create'),
  validate(resourceIdParamsSchema, 'params'),
  validate(
    z.object({
      quantityKg: correctionWeight,
      expectedQuantityKg: correctionWeight,
      reason: z.string().trim().min(1).max(500),
    }),
  ),
  batchController.correctHarvestWeight,
);
export = router;
