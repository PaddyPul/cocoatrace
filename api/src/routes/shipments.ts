import * as originEvidence from '../modules/originEvidence/workflow';
import {listShipmentPage,summarizeShipments} from '../modules/catalog/shipments';
import { Router } from 'express';
import { requireAuth, requirePermission } from '../middleware/auth';
import validate from '../middleware/validate';
import { createMilestoneSchema, updateShipmentDetailsSchema, resourceIdParamsSchema } from '../validation';
import * as shipmentController from '../controllers/shipmentController';

const router = Router();

router.get('/shipments', requireAuth, requirePermission('shipment.read'), shipmentController.listShipments);
router.get('/shipments/page',requireAuth,requirePermission('shipment.read'),listShipmentPage);
router.get('/shipments/summary',requireAuth,requirePermission('shipment.read'),summarizeShipments);
router.get('/shipments/:id', requireAuth, requirePermission('shipment.read'), validate(resourceIdParamsSchema, 'params'), shipmentController.getShipment);
router.patch('/shipments/:id/details', requireAuth, requirePermission('shipment.update'), validate(updateShipmentDetailsSchema), shipmentController.updateShipmentDetails);
router.post('/shipments/:id/milestones', requireAuth, requirePermission('shipment.update'), validate(createMilestoneSchema), shipmentController.recordMilestone);

router.get('/shipments/:id/origin-evidence', requireAuth, requirePermission('shipment.read'), validate(resourceIdParamsSchema, 'params'), originEvidence.getOriginEvidence);
router.post('/shipments/:id/origin-evidence', requireAuth, requirePermission('shipment.update'), validate(resourceIdParamsSchema, 'params'), originEvidence.submitOriginEvidence);
router.post('/shipments/:id/origin-evidence/review', requireAuth, requirePermission('shipment.update'), validate(resourceIdParamsSchema, 'params'), originEvidence.reviewOriginEvidence);

router.get('/shipments/:id/origin-impact', requireAuth, requirePermission('batch.read'), validate(resourceIdParamsSchema, 'params'), originEvidence.getPlotImpact);

export = router;
