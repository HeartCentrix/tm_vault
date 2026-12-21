import { expect, test } from '@playwright/test';

test.use({ baseURL: process.env.E2E_URL || 'http://127.0.0.1:5189', actionTimeout: 5000 });
const tenant = { id: '10000000-0000-0000-0000-000000000001', type: 'M365', displayName: 'Demo' };

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('user', JSON.stringify({ id: 'qa' })));
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.includes('datasource/url')) return route.fulfill({ status: 503, json: {} });
    const json = path.endsWith('/tenants') ? [tenant] : { id: 'qa', roles: [] };
    return route.fulfill({ json });
  });
  await page.goto('/tenants');
  await expect(page.getByRole('button', { name: 'Open Demo M365' })).toBeVisible();
});

test('skip navigation and activate a tenant without a pointer', async ({ page }) => {
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to main content' });
  await expect(skip).toBeFocused();
  await skip.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('textbox', { name: 'Search data sources' })).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const tenantButton = page.getByRole('button', { name: 'Open Demo M365' });
  await expect(tenantButton).toBeFocused();
  await expect(tenantButton).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(tenant.id + '/m365/overview'));
});

test('account and source popovers return focus and announce state', async ({ page }) => {
  const account = page.getByRole('button', { name: 'Account options' });
  await account.press('Space');
  await expect(account).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Use system theme' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(account).toHaveAttribute('aria-expanded', 'false');
  await expect(account).toBeFocused();

  const trigger = page.getByRole('button', { name: /Choose data source/ });
  await trigger.press('Enter');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('textbox', { name: 'Filter data sources' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await trigger.press('Enter');
  await page.locator('#source-picker').getByRole('button', { name: 'Add data source' }).press('Space');
  const dialog = page.getByRole('dialog', { name: 'Add Data Source' });
  await expect(dialog.getByRole('button', { name: /Close/ })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Connect Microsoft 365' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('alert')).toContainText('Could not connect');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});
