import { expect, test } from '@playwright/test';

test.use({ baseURL: process.env.E2E_URL || 'http://127.0.0.1:5189', actionTimeout: 5000 });

test('system changes, explicit overrides and reset stay in sync across tabs', async ({ page, context }) => {
  await context.addInitScript(() => localStorage.setItem('user', JSON.stringify({ id: 'qa' })));
  await context.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ json: path.endsWith('/tenants') ? [] : { id: 'qa', roles: [] } });
  });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/configuration');
  const root = page.locator('html');
  await expect(page.getByLabel('Switch to light mode')).toBeVisible();
  await expect(root).toHaveCSS('color-scheme', 'dark');
  expect(await page.evaluate(() => localStorage.getItem('tm-theme'))).toBeNull();
  await page.emulateMedia({ colorScheme: 'light' });
  await page.getByLabel('Switch to dark mode').click();
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.getByLabel('Switch to light mode')).toBeVisible();
  const tab = await context.newPage();
  await tab.emulateMedia({ colorScheme: 'light' });
  await tab.goto('/configuration');
  await tab.getByLabel('Switch to light mode').click();
  await expect(page.getByLabel('Switch to dark mode')).toBeVisible();
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(root).toHaveAttribute('data-theme', 'light');
  await page.locator('.user-menu .avatar').click();
  await page.getByRole('button', { name: 'Use system theme' }).click();
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await expect(tab.locator('html')).toHaveAttribute('data-theme', 'light');
  await tab.emulateMedia({ colorScheme: 'dark' });
  await expect(tab.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('sign-in follows the system with unreadable theme storage', async ({ page }) => {
  await page.route('**/api/**', route => route.fulfill({ status: 401, json: {} }));
  await page.addInitScript(() => {
    const read = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (key === 'tm-theme') throw new Error('Storage disabled');
      return read.call(this, key);
    };
  });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/signin');
  await expect(page.locator('.auth-card')).toHaveCSS('background-color', 'rgb(36, 32, 25)');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('.auth-card')).not.toHaveCSS('background-color', 'rgb(36, 32, 25)');
});
