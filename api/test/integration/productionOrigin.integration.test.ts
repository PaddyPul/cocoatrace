import request from 'supertest';
import { afterAll, expect, it } from 'vitest';
import app from '../../src/app';
import { getClient, pool, query } from '../../src/db';
import { createOriginAccounts, password } from '../fixtures/origin-evidence/localScenario';

async function session(email: string) {
  const login = await request(app).post('/auth/login').send({ email, password });
  expect(login.status).toBe(200);
  const token = login.body.accessToken as string;
  return {
    get: (path: string) => request(app).get(path).set('Authorization', `Bearer ${token}`),
    post: (path: string, body: object) =>
      request(app).post(path).set('Authorization', `Bearer ${token}`).send(body),
  };
}

afterAll(async () => pool.end());

it('turns plot-linked harvest into marketplace stock and submits its recorded production evidence', async () => {
  const client = await getClient();
  let scenario;
  try {
    scenario = await createOriginAccounts(client);
  } finally {
    client.release();
  }
  const supplier = await session(scenario.supplier.email);
  const buyer = await session(scenario.buyers[0].email);
  const farm = await supplier.post('/farms', {
    name: 'Karatina local production test',
    country: 'KE',
    region: 'Nyeri',
    district: 'Karatina',
  });
  expect(farm.status, JSON.stringify(farm.body)).toBe(201);
  const inputs = [];
  let correctionBatch = '';
  for (const [i, kg] of [80, 100, 120].entries()) {
    const plot = await supplier.post(`/farms/${farm.body.id}/plots`, {
      plotCode: `P-${i + 1}`,
      areaHectares: 2,
      crops: ['coffee'],
      gpsLat: -0.483321 - i / 1000,
      gpsLng: 37.127922,
    });
    expect(plot.status, JSON.stringify(plot.body)).toBe(201);
    const batch = await supplier.post('/batches', {
      farmId: farm.body.id,
      plotIds: [plot.body.id],
      crop: 'coffee',
      harvestDate: '2026-11-20',
      quantityKg: kg,
    });
    expect(batch.status, JSON.stringify(batch.body)).toBe(201);
    inputs.push({ holdingId: batch.body.holding_id as string, grams: kg * 1000 });
    if (i === 0) {
      correctionBatch = String(batch.body.id);
      const path = `/batches/${correctionBatch}/weight-corrections`;
      const correction = { expectedQuantityKg: 80, quantityKg: 81, reason: 'Reweighed test stock' };
      expect((await buyer.post(path, correction)).status).toBe(403);
      const corrected = await supplier.post(path, correction);
      expect(corrected.status, JSON.stringify(corrected.body)).toBe(200);
      const result = await query(
        `SELECT b.quantity_kg AS batch_kg,h.quantity_kg AS holding_kg,l.quantity_kg AS lot_kg
         FROM harvest_batches b JOIN batch_holdings h ON h.batch_id=b.id
         JOIN material_lots l ON l.batch_id=b.id WHERE b.id=$1`,
        [correctionBatch],
      );
      expect(Object.values(result.rows[0]).map(Number)).toEqual([81, 81, 81]);
      expect((await supplier.post(path, correction)).status).toBe(409);
      expect(
        (await supplier.post(path, { ...correction, expectedQuantityKg: 81, quantityKg: 80 }))
          .status,
      ).toBe(200);
    }
  }
  expect((await buyer.get('/production/inputs')).status).toBe(403);
  expect((await supplier.get('/production/inputs')).body.items).toHaveLength(3);
  const payload = {
    reference: 'KARATINA-MILL-01',
    productCode: '090111',
    eventType: 'process',
    outputGrams: 270000,
    lossGrams: 30000,
    inputs,
  };
  expect((await supplier.post('/production/events', { ...payload, lossGrams: 29999 })).status).toBe(
    400,
  );
  expect((await buyer.post('/production/events', payload)).status).toBe(403);
  const produced = await supplier.post('/production/events', payload);
  expect(produced.status, JSON.stringify(produced.body)).toBe(201);
  expect((await supplier.post('/production/events', payload)).status).toBe(404);
  expect(
    (
      await supplier.post(`/batches/${correctionBatch}/weight-corrections`, {
        expectedQuantityKg: 80,
        quantityKg: 82,
        reason: 'Attempt to change used stock',
      })
    ).status,
  ).toBe(409);
  const register = await supplier.get('/batches/page?activity=process');
  expect(register.status, JSON.stringify(register.body)).toBe(200);
  expect(register.body.items).toEqual([
    expect.objectContaining({ id: produced.body.batchId, activity: 'process' }),
  ]);
  const remaining = await supplier.get('/production/inputs');
  expect(remaining.body.items).toEqual([
    expect.objectContaining({ batchId: produced.body.batchId, quantityKg: 270 }),
  ]);
  const listing = await supplier.post(`/batches/${produced.body.batchId}/push-to-marketplace`, {
    quantityKg: 270,
    pricePerKg: 5,
    currency: 'EUR',
    incoterm: 'FOB',
    originLocation: 'Mombasa',
    destinationLocation: 'Antwerp',
  });
  expect(listing.status, JSON.stringify(listing.body)).toBe(201);
  const offer = await buyer.post(`/listings/${listing.body.id}/offers`, {
    quantityKg: 120,
    offeredPricePerKg: 5,
    currency: 'EUR',
  });
  expect(offer.status, JSON.stringify(offer.body)).toBe(201);
  const acceptance = await supplier.post(`/offers/${offer.body.id}/accept`, {});
  expect(acceptance.status, JSON.stringify(acceptance.body)).toBe(200);
  const shipment = acceptance.body.shipment.id as string;
  const path = `/shipments/${shipment}/origin-evidence`;
  const dispatch = () =>
    supplier.post(`/shipments/${shipment}/milestones`, { milestone: 'loaded' });
  expect((await dispatch()).body.code).toBe('ORIGIN_EVIDENCE_HOLD');
  const buyerWorkspace = (await buyer.get(path)).body;
  expect(buyerWorkspace.preparedEvidence).toBeNull();
  expect(buyerWorkspace.contractTrace).toEqual({ batchId: produced.body.batchId, quantityKg: 120 });
  const draft = (await supplier.get(path)).body.preparedEvidence;
  expect(draft.productionPeriod).toBe('2026-11-20 to 2026-11-20');
  expect(draft.activities).toHaveLength(4);
  expect(draft.allocations).toEqual([{ lotId: produced.body.batchId, grams: 120000 }]);
  expect(draft.plots).toHaveLength(3);
  for (const plot of draft.plots)
    Object.assign(plot, {
      locationEvidence: 'Test location record',
      landUseEvidence: 'Test land use record',
      legalityEvidence: 'Test legality record',
    });
  const tampered = structuredClone(draft);
  tampered.activities[3].reference = 'Hidden inventory rewrite';
  expect((await supplier.post(path, { baseRevision: 0, evidence: tampered })).status).toBe(409);
  const submitted = await supplier.post(path, { baseRevision: 0, evidence: draft });
  expect(submitted.status, JSON.stringify(submitted.body)).toBe(201);
  expect((await buyer.get(path)).body.current.assessment.shipmentGrams).toBe(120000);
  expect(
    (
      await buyer.post(`${path}/review`, {
        revision: 1,
        decision: 'accepted',
        note: 'Approved test evidence.',
      })
    ).status,
  ).toBe(200);
  const revision2 = await supplier.post(path, { baseRevision: 1, evidence: draft });
  expect(revision2.status, JSON.stringify(revision2.body)).toBe(201);
  const revised = (await buyer.get(path)).body;
  expect(revised.canReview).toBe(true);
  expect(revised.current).toMatchObject({ revision: 2, decision: null });
  expect(revised.history[1]).toMatchObject({ revision: 1, decision: 'accepted' });
  expect((await dispatch()).body.code).toBe('ORIGIN_EVIDENCE_HOLD');
  expect(
    (await buyer.post(`${path}/review`, { revision: 1, decision: 'accepted', note: 'Stale' }))
      .status,
  ).toBe(409);
  expect(
    (
      await buyer.post(`${path}/review`, {
        revision: 2,
        decision: 'accepted',
        note: 'Approved revision 2',
      })
    ).status,
  ).toBe(200);
  expect((await dispatch()).body.code).not.toBe('ORIGIN_EVIDENCE_HOLD');
  const {
    rows: [output],
  } = await query('SELECT lot_type FROM material_lots WHERE batch_id=$1', [produced.body.batchId]);
  expect(output.lot_type).toBe('production');
});
