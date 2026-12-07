import {
  createFinishedSpec,
  finishedSpecs,
  finishedSpecSchema,
  supplierIntakeSchema,
  receiveSupplierIngredient,
  finishedRelease,
  releaseFinishedBatch,
  packingSchema,
} from './finishedProducts';
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requirePermission } from '../../middleware/auth';
import validate from '../../middleware/validate';
import { productionInput, productionStock, recordProduction } from './workflow';

const router = Router();
router.get(
  '/production/inputs',
  requireAuth,
  requirePermission('batch.create'),
  async (req, res, next) => {
    try {
      const search = z.string().trim().max(100).default('').parse(req.query.search);
      res
        .set('Cache-Control', 'private, no-store')
        .json(await productionStock(req.user!.organizationId, search));
    } catch (error) {
      next(error);
    }
  },
);
router.post(
  '/production/events',
  requireAuth,
  requirePermission('batch.create'),
  requirePermission('holding.create'),
  validate(productionInput),
  async (req, res, next) => {
    try {
      res.status(201).json(await recordProduction(req.user!, req.body));
    } catch (error) {
      next(error);
    }
  },
);

const finishedBatchParams = z.object({ id: z.string().uuid() });
router.get(
  '/production/specifications',
  requireAuth,
  requirePermission('batch.create'),
  async (req, res, next) => {
    try {
      res.json(await finishedSpecs(req.user!.organizationId));
    } catch (error) {
      next(error);
    }
  },
);
router.post(
  '/production/specifications',
  requireAuth,
  requirePermission('batch.create'),
  validate(finishedSpecSchema),
  async (req, res, next) => {
    try {
      res.status(201).json(await createFinishedSpec(req.user!, req.body));
    } catch (error) {
      next(error);
    }
  },
);
router.post(
  '/production/supplier-intakes',
  requireAuth,
  requirePermission('batch.create'),
  requirePermission('holding.create'),
  validate(supplierIntakeSchema),
  async (req, res, next) => {
    try {
      res.status(201).json(await receiveSupplierIngredient(req.user!, req.body));
    } catch (error) {
      next(error);
    }
  },
);
router.get(
  '/production/finished/:id',
  requireAuth,
  requirePermission('batch.create'),
  validate(finishedBatchParams, 'params'),
  async (req, res, next) => {
    try {
      res.json(await finishedRelease(String(req.params.id), req.user!.organizationId));
    } catch (error) {
      next(error);
    }
  },
);
router.post(
  '/production/finished/:id/release',
  requireAuth,
  requirePermission('batch.create'),
  requirePermission('listing.create'),
  validate(finishedBatchParams, 'params'),
  validate(packingSchema),
  async (req, res, next) => {
    try {
      res.json(await releaseFinishedBatch(req.user!, String(req.params.id), req.body));
    } catch (error) {
      next(error);
    }
  },
);
export default router;
