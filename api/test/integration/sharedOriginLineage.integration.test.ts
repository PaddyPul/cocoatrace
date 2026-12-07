import request from 'supertest';
import { afterAll, expect, it } from 'vitest';
import app from '../../src/app';
import { getClient, pool, query } from '../../src/db';
import {
  createOriginScenario,
  password,
  shipmentEvidence,
} from '../fixtures/origin-evidence/localScenario';

async function login(email: string) {
  const response = await request(app).post('/auth/login').send({ email, password });
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  const token = response.body.accessToken as string;
  return {
    get: (path: string) => request(app).get(path).set('Authorization', `Bearer ${token}`),
    post: (path: string, data: object) =>
      request(app).post(path).set('Authorization', `Bearer ${token}`).send(data),
  };
}

afterAll(async () => pool.end());

it('traces a shared lot through two dispatched shipments and holds recall-affected inventory', async () => {
  const client = await getClient();
  let scenario;
  try {
    scenario = await createOriginScenario(client);
  } finally {
    client.release();
  }
  const [a, b, c] = scenario.shipments;
  const supplier = await login(scenario.supplier.email);
  const [buyerA, buyerB] = await Promise.all([login(a.buyer.email), login(b.buyer.email)]);
  const route = (shipment: typeof a) => `/shipments/${shipment.id}/origin-evidence`;
  const update = (shipment: typeof a, baseRevision = 0, evidence = shipmentEvidence(shipment.kg)) =>
    supplier.post(route(shipment), { baseRevision, evidence });
  const approve = (buyer: typeof buyerA, shipment: typeof a, revision: number) =>
    buyer.post(`${route(shipment)}/review`, {
      revision,
      decision: 'accepted',
      note: 'Reviewed evidence.',
    });
  const dispatch = (shipment: typeof a, milestone = 'loaded') =>
    supplier.post(`/shipments/${shipment.id}/milestones`, { milestone });
  const impactPath = `/shipments/${a.id}/origin-impact?plotId=C`;

  for (const shipment of [a, b]) {
    const submitted = await update(shipment);
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(201);
  }
  expect((await update(c)).status).toBe(409);
  expect((await buyerA.get(impactPath)).status).toBe(404);
  const preview = await supplier.get(impactPath);
  expect(preview.status, JSON.stringify(preview.body)).toBe(200);
  expect(preview.body.stock).toEqual({ remaining: '270.000', reserved: '240.000' });
  expect(preview.body.shipments).toHaveLength(2);

  expect((await approve(buyerB, b, 1)).status).toBe(200);
  const corrected = shipmentEvidence(120);
  corrected.plots[2].locationEvidence = 'DEMO-PLOT-C-REVISION-2';
  expect((await update(a, 1, corrected)).status).toBe(201);
  expect((await buyerB.get(route(b))).body.stalePlots).toEqual(['C']);
  expect((await dispatch(b)).body.code).toBe('ORIGIN_EVIDENCE_HOLD');
  expect((await update(b, 1)).status).toBe(409);
  expect((await update(b, 1, corrected)).status).toBe(201);
  expect((await approve(buyerA, a, 2)).status).toBe(200);
  expect((await approve(buyerB, b, 2)).status).toBe(200);
  for (const shipment of [a, b]) {
    const loaded = await dispatch(shipment);
    expect(loaded.status, JSON.stringify(loaded.body)).toBe(200);
  }

  const dispatched = await supplier.get(impactPath);
  expect(dispatched.body.stock).toEqual({ remaining: '30.000', reserved: '0.000' });
  expect(dispatched.body.shipments).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ shipmentId: a.id, dispatched: true, quantityKg: '120.000' }),
      expect.objectContaining({ shipmentId: b.id, dispatched: true, quantityKg: '120.000' }),
    ]),
  );

  const {
    rows: [firstPackage],
  } = await query<{ lot_id: string }>(
    `SELECT lot_id FROM lot_distributions WHERE shipment_id=$1 AND distribution_reference LIKE 'ORIGIN-SHIP-%'`,
    [a.id],
  );
  const traceBack = await buyerA.get(`/traceability/lots/${firstPackage.lot_id}/trace-back`);
  expect(traceBack.status, JSON.stringify(traceBack.body)).toBe(200);
  expect(
    traceBack.body.sourceLots.map((lot: { sourceLabel: string }) => lot.sourceLabel).sort(),
  ).toEqual([
    'Synthetic producer A · A',
    'Synthetic producer B · B',
    'Synthetic producer C · C',
  ]);
  const {
    rows: [legacy],
  } = await query<{ lot_id: string }>(
    'SELECT lot_id FROM lot_distributions WHERE distribution_reference=$1',
    [`SHIP-${a.id}`],
  );
  const overlap = await supplier.post('/traceability/recall-impact', {
    lots: [
      { lotId: legacy.lot_id },
      ...dispatched.body.receiptLotIds.map((lotId: string) => ({ lotId })),
    ],
  });
  expect(overlap.status, JSON.stringify(overlap.body)).toBe(200);
  expect(overlap.body.totals).toMatchObject({
    distributedRecallQuantityKg: 240,
    recipientCount: 2,
  });

  expect((await buyerB.get(`/traceability/lots/${firstPackage.lot_id}/trace-back`)).status).toBe(
    403,
  );

  const recall = await supplier.post('/recalls', {
    originPlotId: 'C',
    referenceCode: `KARATINA-${a.id}`,
    title: 'Synthetic plot recall',
    reason: 'Synthetic contamination investigation.',
    instructions: 'Hold affected coffee for inspection.',
    severity: 'warning',
  });
  expect(recall.status, JSON.stringify(recall.body)).toBe(201);
  expect(recall.body.batch_ids).toHaveLength(1);
  expect(recall.body.impact).toMatchObject({ distributedRecallQuantityKg: 240, recipientCount: 2 });
  expect(
    (await buyerA.post(`/shipments/${a.id}/milestones`, { milestone: 'departed' })).body.code,
  ).toBe('ACTIVE_RECALL');
});
