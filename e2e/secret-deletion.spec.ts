import { expect, test } from '@playwright/test';

test.use({ baseURL: process.env.E2E_URL || 'http://127.0.0.1:5189', actionTimeout: 5000 });

test('the secret list only drops a row after successful deletion', async ({ page }) => {
  const tenant = { id: '10000000-0000-0000-0000-000000000001', type: 'M365', displayName: 'Demo' };
  const user = { id: 'qa', roles: ['SUPER_ADMIN'] };
  let rejected = true;
  await page.addInitScript(u => localStorage.setItem('user', JSON.stringify(u)), user);
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/secrets/example') && route.request().method() === 'DELETE') {
      return route.fulfill({ status: rejected ? 403 : 204 });
    }
    const json = path.endsWith('/secrets') ? { items: [{ id: 'example', name: 'Demo login', type: 'SQL_SERVER_LOGIN' }] }
      : path.endsWith('/tenants') ? [tenant] : path.endsWith('/auth/me') ? user
      : path.endsWith('/policies') ? [] : tenant;
    return route.fulfill({ json });
  });
  await page.goto(`/tenants/${tenant.id}/m365/protection/settings`);
  await page.getByRole('button', { name: 'Secrets', exact: true }).click();
  const row = page.getByRole('link', { name: 'Demo login' });
  page.on('dialog', dialog => dialog.accept());
  for (const fail of [true, false]) {
    rejected = fail;
    await row.click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    if (fail) {
      await expect(page.getByRole('alert')).toContainText('Could not confirm deletion');
      await expect(row).toBeVisible();
    }
  }
  await expect(row).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});
