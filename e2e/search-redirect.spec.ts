import { test, expect } from '@playwright/test';
import { fixture, tenant } from './chatFixture';
import { baseURL } from './origin';

const bookmark = `${baseURL}/tenants/${tenant}/m365/global-search?q=test&tenantId=other#old`;

test('old search bookmarks stay in the tenant and discard unscoped queries', async ({ page }) => {
  const calls = await fixture(page);
  await page.goto(bookmark);
  await expect(page).toHaveURL(`${baseURL}/tenants/${tenant}/m365/protection/recovery`);
  await expect.poll(() => calls.some(call => call.path.endsWith('/with-backups'))).toBe(true);
  expect(calls.some(call => /\/v1\/search(\/|$)/.test(call.path))).toBe(false);
  expect(calls.some(call => call.query.get('tenantId') === 'other')).toBe(false);
});

test('signed-out search bookmarks retain the login gate', async ({ page }) => {
  await page.route('**/api/**', route => route.fulfill({ status: 401, json: {} }));
  await page.goto(bookmark);
  await expect(page).toHaveURL(baseURL + '/signin');
});
