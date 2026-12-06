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
                specification: { name: 'Cocoa walnut blend', version: '1', productCode: '1806' },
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
                  quantityKg: 80,
                  plotCode: 'BEPO-COCOA-01',
                  needsHarvestDeclaration: true,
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
  await page.getByRole('button', { name: 'Record batch', exact: true }).click();
  await page.getByLabel('Finished product specification').selectOption('recipe');
  await page.getByLabel('Add stock to this event').selectOption('cocoa');
  await page.getByLabel('Add stock to this event').selectOption('walnut');
  await page.getByLabel('Production reference').fill('CW-BLEND-01');
  await page.getByLabel('Output (kg)').fill('120');
  const save = page.getByRole('button', { name: 'Create processed batch' });
  await expect(page.getByText('Output plus loss must equal', { exact: false })).toBeVisible();
  await expect(save).toBeDisabled();
  await page.getByLabel('Output (kg)').fill('100');
  await expect(save).toBeDisabled();
  await page.getByLabel('Ingredient name as written in the recipe').fill('Cocoa');
  await page.getByRole('checkbox', { name: 'I checked the ingredient', exact: false }).check();
  await page.getByRole('button', { name: 'Overview', exact: true }).click();
  await page.getByRole('button', { name: 'Record batch', exact: true }).click();
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page).toHaveURL(/\/batches\/finished$/);
  expect(submissions).toEqual([
    expect.objectContaining({
      outputGrams: 100000,
      lossGrams: 0,
      inputs: [
        { holdingId: 'cocoa', grams: 80000, harvestDeclaration: { name: 'Cocoa', allergens: [] } },
        { holdingId: 'walnut', grams: 20000 },
      ],
    }),
  ]);
});
