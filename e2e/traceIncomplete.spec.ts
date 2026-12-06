import { test, expect, type Page } from '@playwright/test';

async function openRecallCenter(page: Page) {
  await page.addInitScript(() =>
    localStorage.setItem(
      'ct_user',
      JSON.stringify({
        id: 'manager',
        organizationId: 'supplier',
        roles: ['supplier_admin'],
        permissions: ['*'],
        name: 'Manager',
      }),
    ),
  );
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/trace-forward')) {
      await route.fulfill({
        status: 422,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'TRACE_ANALYSIS_INCOMPLETE',
          error:
            'Trace analysis incomplete (WORK_LIMIT). No safety clearance is established. Keep suspect material isolated and escalate to the recall manager; no partial recall was activated.',
          analysis: { status: 'incomplete', reason: 'WORK_LIMIT', safetyClearance: false },
        }),
      });
      return;
    }
    if (path === '/api/recalls/page') {
      await route.fulfill({ json: { items: [], hasMore: false, nextCursor: null } });
      return;
    }
    if (path === '/api/recalls/summary') {
      await route.fulfill({ json: { count: 0, active_count: 0 } });
      return;
    }
    const body =
      path === '/api/me'
        ? {
            id: 'manager',
            organization_id: 'supplier',
            roles: ['supplier_admin'],
            permissions: ['*'],
            name: 'Manager',
          }
        : path === '/api/onboarding'
          ? { status: 'completed' }
          : path === '/api/traceability/lots/page'
            ? {
                items: [
                  {
                    id: 'lot',
                    lotCode: 'LOT-1',
                    lotType: 'source',
                    productName: 'Material',
                    quantityKg: 10,
                    downstreamLotCount: 1,
                  },
                ],
                nextCursor: null,
                hasMore: false,
              }
            : [];
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });
  await page.goto('/recalls');
}

test('incomplete trace explains the safety boundary without publishing a partial scope', async ({
  page,
}) => {
  await openRecallCenter(page);
  await page.getByRole('button', { name: 'Show the journey', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText(
    'Keep any goods you are worried about on hold',
  );
  await expect(page.getByText('The journey', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Who got it?', { exact: true })).toHaveCount(0);
});

test('recall activation keeps native form controls legible with a light browser preference', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await openRecallCenter(page);
  await page.getByRole('button', { name: 'Start a recall', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Start a recall', exact: true });
  const reference = dialog.getByRole('textbox', { name: 'Reference code' });
  await expect(reference).toHaveCSS('background-color', 'rgb(10, 16, 13)');
  await reference.fill('DEV-RECALL');
  await expect(reference).toHaveCSS('color', 'rgb(237, 245, 234)');
  const instructions = dialog.getByRole('textbox', { name: 'Consumer/operator instructions' });
  await expect(instructions).toHaveCSS('background-color', 'rgb(10, 16, 13)');
  const severity = dialog.getByRole('combobox', { name: 'Recall severity' });
  await expect(severity).toHaveCSS('color-scheme', 'dark');
  await severity.selectOption('critical');
  await expect(severity).toHaveValue('critical');
});

test('answers both batch questions in plain language without adding amounts from different steps', async ({
  page,
}) => {
  await openRecallCenter(page);
  const lot = {
    id: 'lot',
    lotCode: 'LOT-1',
    lotType: 'source',
    productName: 'Material',
    quantityKg: 10,
  };
  const pack = {
    id: 'pack',
    lotCode: 'PACK-1',
    lotType: 'packaging',
    productName: 'Chocolate',
    quantityKg: 8,
  };
  const input = {
    ...lot,
    quantityRequiredKg: 10,
    relationshipDepth: 0,
    allocationConfidence: 'declared',
  };
  const affected = {
    ...pack,
    recallQuantityKg: 8,
    relationshipDepth: 1,
    allocationConfidence: 'declared',
  };
  const details = { exactness: 'declared', warnings: [], assumptions: [] };
  await page.route('**/api/traceability/**/trace-back*', (route) =>
    route.fulfill({
      json: {
        ...details,
        direction: 'trace-back',
        targetLot: lot,
        queryQuantityKg: 8,
        tracedLots: [input],
        sourceLots: [input],
      },
    }),
  );
  await page.route('**/api/traceability/**/trace-forward*', (route) =>
    route.fulfill({
      json: {
        ...details,
        direction: 'trace-forward',
        impactedLots: [{ ...input, recallQuantityKg: 10 }, affected],
        leafLots: [affected],
        links: [{ id: 'make', from: lot.id, to: pack.id, inputKg: 10 }],
        impactedDistributions: [
          {
            id: 'delivery-a',
            lotId: pack.id,
            recipientName: 'Northstar',
            distributionReference: 'SHIP-A',
            quantityKg: 4,
            recallQuantityKg: 4,
          },
          {
            id: 'delivery-b',
            lotId: pack.id,
            recipientName: 'Northstar',
            distributionReference: 'SHIP-B',
            quantityKg: 2,
            recallQuantityKg: 2,
          },
        ],
        recipients: [
          { organizationId: 'buyer', name: 'Northstar', recallQuantityKg: 6, distributionCount: 2 },
        ],
        totals: {
          impactedLotCount: 2,
          leafRecallQuantityKg: 8,
          distributedRecallQuantityKg: 6,
          recipientCount: 1,
        },
      },
    }),
  );
  await page.getByRole('radio', { name: /^Where did it come from/ }).check();
  await page.getByRole('button', { name: 'Show the journey' }).click();
  const results = page.getByRole('region', { name: 'Batch journey results' });
  await expect(results.getByText('10 kg of Material')).toBeVisible();
  await page.getByRole('radio', { name: /^Where did it go/ }).check();
  await expect(results).toHaveCount(0);
  await page.getByRole('button', { name: 'Show the journey' }).click();
  await expect(results.getByRole('heading', { name: 'Who got it?' })).toBeVisible();
  await expect(results.getByText('Northstar', { exact: true }).first()).toBeVisible();
  await expect(results.getByText('6 kg sent in 2 recorded deliveries')).toBeVisible();
  await expect(results.getByText('Affected amounts in the last batches')).toBeVisible();
  const diagram = results.getByRole('region', { name: /Batch flow diagram/ });
  await expect(diagram.getByText('Chocolate', { exact: true })).toBeVisible();
  await expect(diagram.locator('svg path[marker-end]')).toHaveCount(3);
  await results.getByText('Read the connections and amounts').click();
  await expect(
    results.getByText('10 kg used from Material (LOT-1) → Chocolate (PACK-1)'),
  ).toBeVisible();
  await expect(
    results.getByText('4 kg sent from Chocolate (PACK-1) → Northstar (SHIP-A)'),
  ).toBeVisible();
  await expect(results.getByText('Depth', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Review a recall for this batch' })).toBeVisible();
});
