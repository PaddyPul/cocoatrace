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
export default router;
