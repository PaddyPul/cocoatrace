import request from 'supertest';
import { afterAll, expect, it } from 'vitest';
import app from '../../src/app';
import { getClient, pool, query } from '../../src/db';
import { createOriginAccounts, password } from '../fixtures/origin-evidence/localScenario';

async function login(email: string) {
  const response = await request(app).post('/auth/login').send({ email, password });
  expect(response.status).toBe(200);
  const auth = `Bearer ${response.body.accessToken}`;
  return {
    post: (path: string, body: object) =>
      request(app).post(path).set('Authorization', auth).send(body),
    get: (path: string) => request(app).get(path).set('Authorization', auth),
  };
}
afterAll(async () => pool.end());

it('releases a correctly labelled cocoa-walnut product, traces shipments and recalls walnut descendants', async () => {
  const client = await getClient();
  let accounts;
  try {
    accounts = await createOriginAccounts(client);
  } finally {
    client.release();
  }
  const supplier = await login(accounts.supplier.email);
  const buyers = await Promise.all(accounts.buyers.slice(0, 2).map(({ email }) => login(email)));
  const ingredients = ['Cocoa preparation', 'Walnut pieces'];
  const allergens = ['Walnut'];
  const cocoa = await supplier.post('/production/supplier-intakes', {
    ingredient: ingredients[0],
    supplier: 'Cocoa supplier',
    supplierLot: 'C-021',
    country: 'GH',
    grams: 80000,
    evidenceReference: 'Synthetic cocoa origin file',
    allergens: [],
    plotEvidenceRequired: true,
    plot: {
      id: 'COCOA-P1',
      producer: 'Synthetic cocoa grower',
      country: 'GH',
      hectares: 2,
      geometry: { type: 'Point', coordinates: [-1.543218, 6.453218] },
      locationEvidence: 'Plot record',
      landUseEvidence: 'Land use record',
      legalityEvidence: 'Production record',
    },
  });
  expect(cocoa.status, JSON.stringify(cocoa.body)).toBe(201);
  const walnut = await supplier.post('/production/supplier-intakes', {
    ingredient: ingredients[1],
    supplier: 'Walnut supplier',
    supplierLot: 'W-074',
    country: 'US',
    grams: 20000,
    evidenceReference: 'Synthetic supplier specification',
    allergens,
    plotEvidenceRequired: false,
  });
  expect(walnut.status, JSON.stringify(walnut.body)).toBe(201);
  const spec = {
    productRef: 'CW-01',
    version: '1',
    name: 'Cocoa–Walnut Blend',
    productCode: '1806',
    market: 'Synthetic test',
    ingredients,
    ingredientGrams: [80000, 20000],
    allergens,
  };
  const product = await supplier.post('/production/specifications', spec);
  expect(product.status, JSON.stringify(product.body)).toBe(201);
  expect((await supplier.post('/production/specifications', spec)).status).toBe(409);
  const production = {
    reference: 'RUN-001',
    finishedSpecId: product.body.id,
    productCode: '1806',
    eventType: 'blend',
    outputGrams: 100000,
    lossGrams: 0,
    inputs: [
      { holdingId: cocoa.body.holdingId, grams: 80000 },
      { holdingId: walnut.body.holdingId, grams: 20000 },
    ],
  };
  expect(
    (
      await supplier.post('/production/events', {
        ...production,
        outputGrams: 99000,
        inputs: [{ ...production.inputs[0], grams: 79000 }, production.inputs[1]],
      })
    ).status,
  ).toBe(409);
  const run = await supplier.post('/production/events', production);
  expect(run.status, JSON.stringify(run.body)).toBe(201);
  const batch = run.body.batchId as string;
  const publish = () =>
    supplier.post(`/batches/${batch}/push-to-marketplace`, {
      quantityKg: 100,
      pricePerKg: 5,
      currency: 'EUR',
      incoterm: 'FOB',
      originLocation: 'Tema',
      destinationLocation: 'Antwerp',
    });
  expect((await publish()).status).toBe(409);
  const release = {
    labelVersion: 'LBL-01',
    labelProductRef: 'CW-01',
    packageReference: 'PACK-01',
    packSize: '1 kg',
    ingredients,
    allergens,
    note: 'Verified against synthetic pack label.',
  };
  expect(
    (await supplier.post(`/production/finished/${batch}/release`, { ...release, allergens: [] }))
      .status,
  ).toBe(409);
  expect((await publish()).status).toBe(409);
  expect((await supplier.post(`/production/finished/${batch}/release`, release)).status).toBe(200);
  let listing = (await publish()).body;
  expect(listing.id).toBeTruthy();

  for (const [index, kg] of [60, 25].entries()) {
    const buyer = buyers[index];
    const offer = await buyer.post(`/listings/${listing.id}/offers`, {
      quantityKg: kg,
      offeredPricePerKg: 5,
      currency: 'EUR',
    });
    expect(offer.status, JSON.stringify(offer.body)).toBe(201);
    const accepted = await supplier.post(`/offers/${offer.body.id}/accept`, {});
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    listing = accepted.body.remainingListing;
    const shipment = accepted.body.shipment.id;
    const contract = accepted.body.contract.id;
    const path = `/shipments/${shipment}/origin-evidence`;
    const draft = (await supplier.get(path)).body.preparedEvidence;
    expect(draft.finishedProduct.packing.labelVersion).toBe('LBL-01');
    const submitted = await supplier.post(path, { baseRevision: 0, evidence: draft });
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(201);
    expect(
      (
        await buyer.post(`${path}/review`, {
          revision: 1,
          decision: 'accepted',
          note: 'Reviewed synthetic shipment.',
        })
      ).status,
    ).toBe(200);
    // Synthetic payment and fee readiness, independent of the origin assertions.
    await query(
      "UPDATE platform_fee_invoices SET policy_version='legacy-recorded' WHERE contract_id=$1",
      [contract],
    );
    await query("UPDATE sales_contracts SET payment_terms_status='agreed' WHERE id=$1", [contract]);
    await query(
      'UPDATE payment_requests SET amount_confirmed=dispatch_required_amount WHERE contract_id=$1',
      [contract],
    );
    const dispatch = await supplier.post(`/shipments/${shipment}/milestones`, {
      milestone: 'loaded',
    });
    expect(dispatch.status, JSON.stringify(dispatch.body)).toBe(200);
  }

  const {
    rows: [source],
  } = await query('SELECT id FROM material_lots WHERE batch_id=$1', [walnut.body.batchId]);
  const {
    rows: [remaining],
  } = await query(
    "SELECT SUM(quantity_kg) AS kg FROM batch_holdings WHERE batch_id=$1 AND status='available'",
    [batch],
  );
  expect(Number(remaining.kg)).toBe(15);
  const recall = await supplier.post('/recalls', {
    referenceCode: 'MIXED-WALNUT-01',
    title: 'Synthetic walnut recall',
    reason: 'Synthetic supplier lot investigation.',
    instructions: 'Hold the affected finished product.',
    severity: 'warning',
    lots: [{ lotId: source.id }],
  });
  expect(recall.status, JSON.stringify(recall.body)).toBe(201);
  expect(recall.body.impact).toMatchObject({ distributedRecallQuantityKg: 85, recipientCount: 2 });
  expect(recall.body.affected_lots).toEqual(
    expect.arrayContaining([expect.objectContaining({ batchId: batch, recallQuantityKg: 100 })]),
  );
});
