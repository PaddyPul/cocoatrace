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
  await page.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('No safety clearance is established');
  await expect(page.getByText('declared allocations', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Trace-forward recipients', { exact: true })).toHaveCount(0);
});

test('recall activation keeps native form controls legible with a light browser preference', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await openRecallCenter(page);
  await page.getByRole('button', { name: 'Activate recall', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Activate recall', exact: true });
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
