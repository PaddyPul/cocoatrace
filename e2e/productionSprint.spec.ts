import { expect, test } from '@playwright/test';

test('supplier records a balanced blend from the full-page workspace', async ({ page }) => {
  const permissions = ['batch.read', 'batch.create', 'holding.create'];
  await page.addInitScript((allowed) => {
    localStorage.setItem(
      'ct_user',
      JSON.stringify({
        id: 'supplier',
        organizationId: 'supplier-org',
        orgType: 'exporter',
        roles: ['supplier_admin'],
        permissions: allowed,
        name: 'Supplier',
      }),
    );
  }, permissions);
  const submissions: unknown[] = [];
  await page.route(
    (url) => url.pathname.startsWith('/api/'),
    async (route) => {
      switch (new URL(route.request().url()).pathname) {
        case '/api/me':
          return route.fulfill({
            json: {
              id: 'supplier',
              organization_id: 'supplier-org',
              org_type: 'exporter',
              roles: ['supplier_admin'],
              permissions,
              name: 'Supplier',
            },
          });
        case '/api/onboarding':
          return route.fulfill({ json: { status: 'completed' } });
        case '/api/batches/page':
          return route.fulfill({ json: { items: [], hasMore: false, nextCursor: null } });
        case '/api/production/specifications':
          return route.fulfill({
            json: [
              {
                id: 'recipe',
                specification: {
                  name: 'Cocoa walnut blend',
                  version: '1',
                  productCode: '1806',
                  ingredients: ['Cocoa', 'Walnut pieces'],
                  ingredientGrams: [80000, 20000],
                },
              },
            ],
          });
        case '/api/production/inputs':
          return route.fulfill({
            json: {
              hasMore: false,
              items: [
                {
                  id: 'cocoa',
                  batchId: 'cocoa-batch',
                  source: 'Beposo',
                  crop: 'cocoa',
                  quantityKg: 60,
                  plotCode: 'BEPO-COCOA-01',
                  needsHarvestDeclaration: true,
                },
                {
                  id: 'cocoa-b',
                  batchId: 'cocoa-batch-b',
                  source: 'Beposo',
                  crop: 'cocoa',
                  quantityKg: 20,
                  ingredient: 'Cocoa',
                  plotCode: 'BEPO-COCOA-02',
                },
                {
                  id: 'walnut',
                  batchId: 'walnut-batch',
                  source: 'Walnut supplier',
                  crop: 'walnut',
                  quantityKg: 20,
                  ingredient: 'Walnut pieces',
                  supplierLot: 'W-074',
                },
              ],
            },
          });
        case '/api/production/events':
          submissions.push(route.request().postDataJSON());
          if (submissions.length === 1)
            return route.fulfill({
              status: 500,
              headers: { 'x-request-id': 'production-test-error' },
              json: { error: 'Internal server error' },
            });
          return route.fulfill({ status: 201, json: { batchId: 'finished' } });
        default:
          return route.fulfill({ status: 404, json: { message: 'Unrelated fixture' } });
      }
    },
  );
  await page.goto('/batches');
  await expect(page).toHaveURL(/\/batches$/);
  await page.getByRole('button', { name: 'Record production' }).click();
  await expect(page.getByRole('dialog', { name: 'Record production' })).toHaveCount(0);
  await expect(
    page.getByRole('navigation', { name: 'Production sections' }).getByRole('button'),
  ).toHaveText(['Overview', 'Recipes', 'Record batch']);
  await page.getByRole('button', { name: 'Start with a recipe' }).click();
  await expect(page.getByRole('button', { name: 'Recipes', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'Cocoa walnut blend · version 1' }).click();
  await page.getByRole('button', { name: 'Next · choose ingredient lots' }).click();
  await page.getByLabel('Planned total ingredient weight (kg)').fill('50');
  await expect(page.getByText('Cocoa · 0 kg selected · 40 kg target')).toBeVisible();
  await expect(page.getByText('Walnut pieces · 0 kg selected · 10 kg target')).toBeVisible();
  await page.getByLabel('Planned total ingredient weight (kg)').clear();
  const picker = page.getByLabel('Choose an ingredient to add');
  await picker.selectOption('cocoa');
  await picker.selectOption('cocoa-b');
  await picker.selectOption('walnut');
  await page.getByLabel('Name in the recipe').fill('Cocoa');
  await page.getByRole('checkbox', { name: 'I checked the ingredient', exact: false }).check();
  await page.getByRole('button', { name: 'Next · check weights' }).click();
  await page.getByLabel('Batch name or number').fill('CW-BLEND-01');
  await page.getByLabel('How much did you make? (kg)').fill('120');
  const save = page.getByRole('button', { name: 'Save batch', exact: true });
  await expect(page.getByText('The weight you made plus', { exact: false })).toBeVisible();
  await expect(save).toBeDisabled();
  await page.getByLabel('How much did you make? (kg)').fill('100');
  await page.reload();
  await page.getByRole('button', { name: 'Record production' }).click();
  await page.getByRole('button', { name: 'Continue batch draft' }).click();
  await expect(page.getByRole('heading', { name: 'Check weights and save' })).toBeVisible();
  await expect(page.getByLabel('Batch name or number')).toHaveValue('CW-BLEND-01');
  await expect(save).toBeEnabled();
  await save.click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'Error reference production-test-error' }),
  ).toBeVisible();
  await expect(page.getByLabel('Batch name or number')).toHaveValue('CW-BLEND-01');
  await save.click();
  await expect(page).toHaveURL(/\/batches\/finished$/);
  expect(submissions).toHaveLength(2);
  expect(submissions[0]).toEqual(submissions[1]);
  expect(submissions.slice(1)).toEqual([
    expect.objectContaining({
      outputGrams: 100000,
      lossGrams: 0,
      inputs: [
        { holdingId: 'cocoa', grams: 60000, harvestDeclaration: { name: 'Cocoa', allergens: [] } },
        { holdingId: 'cocoa-b', grams: 20000 },
        { holdingId: 'walnut', grams: 20000 },
      ],
    }),
  ]);
});

test('buyer gets an action when a newer shipment evidence revision arrives', async ({ page }) => {
  const actor = {
    id: 'buyer',
    organizationId: 'buyer-org',
    orgType: 'importer',
    name: 'Buyer',
    roles: ['buyer'],
    permissions: ['contract.read', 'batch.read', 'shipment.update'],
  };
  let revision = 1;
  let accepted = true;
  await page.addInitScript((user) => localStorage.setItem('ct_user', JSON.stringify(user)), actor);
  await page.route(
    (url) => url.pathname.startsWith('/api/'),
    async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/me')
        return route.fulfill({
          json: { ...actor, organization_id: actor.organizationId, org_type: actor.orgType },
        });
      if (path === '/api/onboarding') return route.fulfill({ json: { status: 'completed' } });
      if (path === '/api/contracts/deal')
        return route.fulfill({
          json: {
            id: 'deal',
            shipment_id: 'shipment',
            status: 'accepted',
            currency: 'EUR',
            seller_organization_id: 'seller-org',
            buyer_organization_id: 'buyer-org',
            quantity_kg: 10,
            price_per_kg: 5,
          },
        });
      if (path === '/api/shipments/shipment/origin-evidence')
        return route.fulfill({
          json: {
            shipmentId: 'shipment',
            canReview: true,
            canSubmit: false,
            canViewImpact: false,
            stalePlots: [],
            history: [],
            contractTrace: { batchId: 'production-batch', quantityKg: 10 },
            current: {
              revision,
              decision: accepted ? 'accepted' : null,
              assessment: { shipmentGrams: 10000, plotIds: ['plot'], blockers: [] },
              evidence: { plots: [{ id: 'plot', producer: 'Beposo', plotCode: 'BEPO-COCOA-01' }] },
            },
          },
        });
      if (path.endsWith('/origin-evidence/review')) {
        expect(route.request().postDataJSON()).toMatchObject({ revision: 2, decision: 'accepted' });
        accepted = true;
        return route.fulfill({ json: { revision, decision: 'accepted' } });
      }
      return route.fulfill({ status: 404, json: { message: 'Unrelated fixture' } });
    },
  );
  await page.goto('/deal-room/deal');
  const panel = page.getByRole('region', { name: 'Shipment origin evidence' });
  await expect(panel.getByText('Revision 1 · Buyer accepted')).toBeVisible();
  revision = 2;
  accepted = false;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(
    panel.getByText('Buyer action required. Review revision 2 before dispatch.'),
  ).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Trace the contracted 10 kg' })).toHaveAttribute(
    'href',
    '/recalls?batch=production-batch&quantity=10',
  );
  await panel.getByLabel('Review note').fill('Reviewed corrected source data.');
  await panel.getByRole('button', { name: 'Accept evidence' }).click();
  await expect(panel.getByText('Revision 2 · Buyer accepted')).toBeVisible();
});
