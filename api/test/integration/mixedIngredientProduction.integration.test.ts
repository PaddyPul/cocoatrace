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
  expect(
    (await supplier.post('/production/events', { ...production, outputGrams: 120000 })).status,
  ).toBe(400);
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

it.each([
  {
    farmName: 'Beposo test farm',
    plotCode: 'BEPO-COCOA-01',
    crop: 'cocoa',
    harvestName: 'Cocoa',
    bought: 'Walnut pieces',
    supplier: 'Walnut test supplier',
    lot: 'W-074',
    country: 'US',
    allergens: ['Walnut'],
    recipe: 'Cocoa walnut blend',
    code: '1806',
  },
  {
    farmName: 'Sobolo test farm',
    plotCode: 'SOBOLO-HIBISCUS-01',
    crop: 'hibiscus',
    harvestName: 'Hibiscus',
    bought: 'Ginger',
    supplier: 'Ginger test supplier',
    lot: 'GINGER-01',
    country: 'GH',
    allergens: [],
    recipe: 'Hibiscus-Ginger drink',
    code: '2202',
  },
])(
  'uses a plot-linked harvest and supplier stock for $recipe without duplicating stock',
  async (scenario) => {
    const client = await getClient();
    let accounts;
    try {
      accounts = await createOriginAccounts(client);
    } finally {
      client.release();
    }
    const supplier = await login(accounts.supplier.email);
    const isSobolo = scenario.crop === 'hibiscus';
    const productRef = isSobolo ? 'SOBOLO-01' : 'CW-01';
    const harvestGrams = isSobolo ? 20000 : 80000;
    const supplierGrams = isSobolo ? 5000 : 20000;
    const farm = await supplier.post('/farms', {
      name: scenario.farmName,
      country: 'GH',
      region: 'Ashanti',
      district: 'Beposo',
    });
    expect(farm.status).toBe(201);
    const plot = await supplier.post(`/farms/${farm.body.id}/plots`, {
      plotCode: scenario.plotCode,
      areaHectares: 2,
      crops: [scenario.crop],
      gpsLat: 7.016,
      gpsLng: -1.362,
    });
    expect(plot.status).toBe(201);
    const cocoa = await supplier.post('/batches', {
      farmId: farm.body.id,
      plotIds: [plot.body.id],
      crop: scenario.crop,
      harvestDate: '2026-11-29',
      quantityKg: 80,
    });
    expect(cocoa.status).toBe(201);
    const walnut = await supplier.post('/production/supplier-intakes', {
      ingredient: scenario.bought,
      supplier: scenario.supplier,
      supplierLot: scenario.lot,
      country: scenario.country,
      grams: 20000,
      evidenceReference: 'Synthetic declaration',
      allergens: scenario.allergens,
      plotEvidenceRequired: true,
      ...(scenario.crop === 'hibiscus'
        ? {
            plot: {
              id: 'GINGER-FIELD-01',
              plotCode: 'GINGER-FIELD-01',
              producer: scenario.supplier,
              country: 'GH',
              hectares: 2,
              geometry: { type: 'Point', coordinates: [-1.29, 6.91] },
              locationEvidence: 'Fixture ginger location',
              landUseEvidence: 'Fixture ginger land use',
              legalityEvidence: 'Fixture ginger legality',
            },
          }
        : {}),
    });
    expect(walnut.status).toBe(201);
    expect((await supplier.get(`/production/inputs?search=${scenario.lot}`)).body.items).toEqual([
      expect.objectContaining({ supplierLot: scenario.lot, quantityKg: 20 }),
    ]);
    const spec = await supplier.post('/production/specifications', {
      productRef,
      version: '1',
      name: scenario.recipe,
      productCode: scenario.code,
      market: 'Synthetic test',
      ingredients: [scenario.harvestName, scenario.bought],
      ingredientGrams: [harvestGrams, supplierGrams],
      allergens: scenario.allergens,
    });
    expect(spec.status).toBe(201);
    const payload = {
      reference: isSobolo ? 'SOBOLO-02' : `${productRef}-BLEND`,
      finishedSpecId: spec.body.id,
      productCode: scenario.code,
      eventType: 'blend',
      outputGrams: harvestGrams + supplierGrams,
      lossGrams: 0,
      inputs: [
        { holdingId: cocoa.body.holding_id, grams: harvestGrams },
        { holdingId: walnut.body.holdingId, grams: supplierGrams },
      ],
    };
    const blocked = await supplier.post('/production/events', payload);
    expect(blocked.status).toBe(409);
    expect(JSON.stringify(blocked.body)).toContain(scenario.farmName);
    const run = await supplier.post('/production/events', {
      ...payload,
      inputs: [
        { ...payload.inputs[0], harvestDeclaration: { name: scenario.harvestName, allergens: [] } },
        payload.inputs[1],
      ],
    });
    expect(run.status, JSON.stringify(run.body)).toBe(201);
    const genealogy = await query(
      `SELECT parent.batch_id, edge.allocated_input_kg
     FROM lot_genealogy_edges edge
     JOIN material_lots parent ON parent.id=edge.source_lot_id
     JOIN material_lots child ON child.id=edge.destination_lot_id WHERE child.batch_id=$1`,
      [run.body.batchId],
    );
    expect(genealogy.rows).toHaveLength(2);
    expect(genealogy.rows).toContainEqual(expect.objectContaining({ batch_id: cocoa.body.id }));
    const recorded = await query('SELECT plot_id FROM origin_lots WHERE external_id=$1', [
      cocoa.body.id,
    ]);
    expect(recorded.rows).toEqual([{ plot_id: plot.body.id }]);
    const release = {
      labelVersion: '1',
      labelProductRef: productRef,
      packageReference: 'BOTTLE-01',
      packSize: '1 kg',
      ingredients: [scenario.harvestName, scenario.bought],
      allergens: scenario.allergens,
      note: 'Checked complete fixture label.',
    };
    const releaseBatch = (batchId: string) =>
      supplier.post(`/production/finished/${batchId}/release`, release);
    expect((await releaseBatch(run.body.batchId)).status).toBe(200);
    let batchId = run.body.batchId;
    for (const action of ['package', 'repack']) {
      const stock = (await supplier.get('/production/inputs')).body.items;
      const input = stock.find((row: { batchId: string }) => row.batchId === batchId);
      const packed = await supplier.post('/production/events', {
        reference: `DRINK-${action}`,
        finishedSpecId: spec.body.id,
        productCode: scenario.code,
        eventType: action,
        outputGrams: 25000,
        lossGrams: 0,
        inputs: [{ holdingId: input.id, grams: 25000 }],
      });
      expect(packed.status, JSON.stringify(packed.body)).toBe(201);
      batchId = packed.body.batchId;
      const waiting = (await supplier.get('/production/inputs')).body.items;
      expect(waiting).not.toContainEqual(expect.objectContaining({ batchId }));
      expect((await releaseBatch(batchId)).status).toBe(200);
      const register = await supplier.get(`/batches/page?activity=${action}`);
      expect(register.body.items).toContainEqual(
        expect.objectContaining({ id: batchId, activity: action }),
      );
    }

    if (scenario.crop === 'hibiscus') {
      const buyer = await login(accounts.buyers[0].email);
      const listing = await supplier.post(`/batches/${batchId}/push-to-marketplace`, {
        quantityKg: 10,
        pricePerKg: 5,
        currency: 'EUR',
        incoterm: 'FOB',
        originLocation: 'Accra',
        destinationLocation: 'Tema',
      });
      expect(listing.status, JSON.stringify(listing.body)).toBe(201);
      const offer = await buyer.post(`/listings/${listing.body.id}/offers`, {
        quantityKg: 10,
        offeredPricePerKg: 5,
        currency: 'EUR',
      });
      expect(offer.status, JSON.stringify(offer.body)).toBe(201);
      const accepted = await supplier.post(`/offers/${offer.body.id}/accept`, {});
      expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
      const path = `/shipments/${accepted.body.shipment.id}/origin-evidence`;
      const draft = (await supplier.get(path)).body.preparedEvidence;
      expect(draft.plots.map((p: { plotCode: string }) => p.plotCode)).toEqual(
        expect.arrayContaining([scenario.plotCode, 'GINGER-FIELD-01']),
      );
      for (const source of draft.plots) {
        source.locationEvidence ||= 'Fixture hibiscus location';
        source.landUseEvidence ||= 'Fixture hibiscus land use';
        source.legalityEvidence ||= 'Fixture hibiscus legality';
      }
      const submitted = await supplier.post(path, { baseRevision: 0, evidence: draft });
      expect(submitted.status, JSON.stringify(submitted.body)).toBe(201);
      const review = await buyer.post(`${path}/review`, {
        revision: 1,
        decision: 'accepted',
        note: 'Checked both fixture ingredient sources.',
      });
      expect(review.status, JSON.stringify(review.body)).toBe(200);
      const lookup = await supplier.get(`/traceability/lots/page?search=${batchId}`);
      expect(lookup.body.items).toContainEqual(
        expect.objectContaining({ batchId, freeStockKg: 15 }),
      );
    }
  },
);

it('records a recipe batch whose reusable ingredient lots come from different countries', async () => {
  const client = await getClient();
  let accounts;
  try {
    accounts = await createOriginAccounts(client);
  } finally {
    client.release();
  }
  const supplier = await login(accounts.supplier.email);
  const receive = (ingredient: string, supplierLot: string, country: string, grams: number) =>
    supplier.post('/production/supplier-intakes', {
      ingredient,
      supplier: `${ingredient} supplier`,
      supplierLot,
      country,
      grams,
      evidenceReference: `${supplierLot} delivery note`,
      allergens: [],
      plotEvidenceRequired: false,
    });
  const ginger = await receive('Dried ginger', 'GT-GINGER-01', 'GH', 4000);
  const tea = await receive('Black tea', 'GT-TEA-01', 'KE', 1000);
  expect(ginger.status).toBe(201);
  expect(tea.status).toBe(201);
  const spec = await supplier.post('/production/specifications', {
    productRef: 'GINGER-TEA',
    version: '1',
    name: 'Mixed Ginger Tea',
    productCode: '0902',
    market: 'Regression test',
    ingredients: ['Dried ginger', 'Black tea'],
    ingredientGrams: [4000, 1000],
    allergens: [],
  });
  expect(spec.status).toBe(201);
  const run = await supplier.post('/production/events', {
    reference: 'GT-MIX-01',
    finishedSpecId: spec.body.id,
    productCode: '0902',
    eventType: 'blend',
    outputGrams: 5000,
    lossGrams: 0,
    inputs: [
      { holdingId: ginger.body.holdingId, grams: 4000 },
      { holdingId: tea.body.holdingId, grams: 1000 },
    ],
  });
  expect(run.status, JSON.stringify(run.body)).toBe(201);
  const output = await query(
    `SELECT b.source_country=o.jurisdiction AS processing_country_matches,
       COUNT(edge.source_lot_id)::int AS input_lots
     FROM harvest_batches b JOIN material_lots ml ON ml.batch_id=b.id
     JOIN lot_genealogy_edges edge ON edge.destination_lot_id=ml.id
     JOIN organizations o ON o.id=b.current_holder_id
     WHERE b.id=$1 GROUP BY b.source_country,o.jurisdiction`,
    [run.body.batchId],
  );
  expect(output.rows).toEqual([{ processing_country_matches: true, input_lots: 2 }]);
});

it('traces HIB-001 into two distinct 12 kg Sobolo batches and back to each recorded input', async () => {
  const client = await getClient();
  let accounts;
  try {
    accounts = await createOriginAccounts(client);
  } finally {
    client.release();
  }
  const supplier = await login(accounts.supplier.email);
  const farm = await supplier.post('/farms', {
    name: 'Hibiscus Farm',
    country: 'GH',
    region: 'Northern',
    district: 'Tamale',
  });
  expect(farm.status).toBe(201);
  const plot = await supplier.post(`/farms/${farm.body.id}/plots`, {
    plotCode: 'HIB-001',
    areaHectares: 1,
    crops: ['hibiscus'],
    gpsLat: 9.407,
    gpsLng: -0.853,
  });
  expect(plot.status).toBe(201);
  const harvest = await supplier.post('/batches', {
    farmId: farm.body.id,
    plotIds: [plot.body.id],
    crop: 'hibiscus',
    harvestDate: '2026-11-29',
    quantityKg: 20,
  });
  expect(harvest.status).toBe(201);
  const ginger = await supplier.post('/production/supplier-intakes', {
    ingredient: 'Ginger',
    supplier: 'Alhassan Supplies',
    supplierLot: 'ALHASSAN-GINGER-01',
    country: 'GH',
    grams: 4000,
    evidenceReference: 'ALHASSAN-DN-01',
    allergens: [],
    plotEvidenceRequired: false,
  });
  expect(ginger.status).toBe(201);
  const spec = await supplier.post('/production/specifications', {
    productRef: 'SOBOLO-TWIN',
    version: '1',
    name: 'Sobolo',
    productCode: '2202',
    market: 'Trace regression',
    ingredients: ['Hibiscus', 'Ginger'],
    ingredientGrams: [10000, 2000],
    allergens: [],
  });
  expect(spec.status).toBe(201);
  const make = (reference: string) =>
    supplier.post('/production/events', {
      reference,
      finishedSpecId: spec.body.id,
      productCode: '2202',
      eventType: 'blend',
      outputGrams: 12000,
      lossGrams: 0,
      inputs: [
        {
          holdingId: harvest.body.holding_id,
          grams: 10000,
          harvestDeclaration: { name: 'Hibiscus', allergens: [] },
        },
        { holdingId: ginger.body.holdingId, grams: 2000 },
      ],
    });
  const first = await make('SOBOLO');
  const second = await make('SOBOLO-PLOT-01');
  expect(first.status, JSON.stringify(first.body)).toBe(201);
  expect(second.status, JSON.stringify(second.body)).toBe(201);
  const {
    rows: [source],
  } = await query<{ id: string }>('SELECT id FROM material_lots WHERE batch_id=$1', [
    harvest.body.id,
  ]);
  const outputLots = await query<{ id: string; batch_id: string }>(
    'SELECT id,batch_id FROM material_lots WHERE batch_id=ANY($1::uuid[]) ORDER BY batch_id',
    [[first.body.batchId, second.body.batchId]],
  );
  expect(outputLots.rows).toHaveLength(2);

  const forward = await supplier.get(`/traceability/lots/${source.id}/trace-forward`);
  expect(forward.status, JSON.stringify(forward.body)).toBe(200);
  expect(
    forward.body.impactedLots
      .filter((lot: { batchId: string }) =>
        [first.body.batchId, second.body.batchId].includes(lot.batchId),
      )
      .map((lot: { batchId: string; productName: string; recallQuantityKg: number }) => ({
        batchId: lot.batchId,
        productName: lot.productName,
        recallQuantityKg: lot.recallQuantityKg,
      }))
      .sort((left: { productName: string }, right: { productName: string }) =>
        left.productName.localeCompare(right.productName),
      ),
  ).toEqual([
    { batchId: first.body.batchId, productName: 'Sobolo · SOBOLO', recallQuantityKg: 12 },
    {
      batchId: second.body.batchId,
      productName: 'Sobolo · SOBOLO-PLOT-01',
      recallQuantityKg: 12,
    },
  ]);

  for (const output of outputLots.rows) {
    const backward = await supplier.get(`/traceability/lots/${output.id}/trace-back`);
    expect(backward.status, JSON.stringify(backward.body)).toBe(200);
    expect(
      backward.body.sourceLots
        .map((lot: { productName: string; quantityRequiredKg: number; sourceLabel: string }) => ({
          productName: lot.productName,
          quantityRequiredKg: lot.quantityRequiredKg,
          sourceLabel: lot.sourceLabel,
        }))
        .sort((left: { productName: string }, right: { productName: string }) =>
          left.productName.localeCompare(right.productName),
        ),
    ).toEqual([
      { productName: 'Ginger', quantityRequiredKg: 2, sourceLabel: 'Alhassan Supplies' },
      {
        productName: 'hibiscus',
        quantityRequiredKg: 10,
        sourceLabel: 'Hibiscus Farm · HIB-001',
      },
    ]);
  }
});
