import { expect, test } from '@playwright/test';
import { fixture, routePath, tenant } from './chatFixture';
import { baseURL } from './origin';

test('history loads on demand, retries, pages within tenant and resets on close', async ({ page }) => {
  await fixture(page);
  const requests: string[] = [];
  let unavailable = true;
  await page.route('**/api/v1/jobs/restore/history?*', route => {
    const query = new URL(route.request().url()).searchParams;
    requests.push(query.get('tenantId') + '/' + query.get('page'));
    if (unavailable) return route.fulfill({ status: 503, json: {} });
    const number = Number(query.get('page'));
    return route.fulfill({ json: { tenantId: tenant, totalPages: 2, totalElements: 21, size: 20, number,
      content: [{ id: 'restore-' + number, status: 'PARTIAL', createdAt: '2026-01-02T10:00:00Z', restoreType: 'IN_PLACE' }] } });
  });
  await page.goto(baseURL + routePath);
  const open = page.getByRole('button', { name: 'Restore history' });
  await expect(open).toBeVisible();
  expect(requests).toHaveLength(0);
  await open.click();
  const dialog = page.getByRole('dialog', { name: 'Tenant restore history' });
  await expect(dialog.getByRole('alert')).toBeVisible();
  unavailable = false;
  await dialog.getByRole('button', { name: 'Retry' }).click();
  await expect(dialog.getByText('restore-1')).toBeVisible();
  await dialog.getByRole('button', { name: 'Next page' }).click();
  await expect(dialog.getByText('restore-2')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Next page' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await open.click();
  await expect(dialog.getByText('restore-1')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
  expect(requests.filter((value, i) => value !== requests[i - 1])).toEqual([1, 2, 1].map(n => tenant + '/' + n));
});
