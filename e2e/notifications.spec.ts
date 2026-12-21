import { expect, test } from '@playwright/test';

test.use({ baseURL: process.env.E2E_URL || 'http://127.0.0.1:5189', actionTimeout: 5000 });

test('admins persist scoped settings, test delivery and remove a masked destination', async ({ page }) => {
  const user = { id: 'qa', roles: ['SUPER_ADMIN'] };
  await page.addInitScript(u => localStorage.setItem('user', JSON.stringify(u)), user);
  const tenant = '10000000-0000-0000-0000-000000000001';
  const hook = { id: 'hook', name: 'Ops', channel: 'slack' };
  let saved = {
    emailEnabled: false, slackEnabled: false, teamsEnabled: false, recipients: [],
    alertThresholds: { critical: true, high: true, medium: false, low: false },
  };
  let added = false;
  let reject = true;
  await page.route('**/api/**', route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    let json: unknown = {};
    if (path.endsWith('/auth/me')) json = user;
    if (path.endsWith('/tenants')) json = [{ id: tenant, type: 'M365', displayName: 'Demo' }];
    if (path.includes('/alerts/')) {
      expect(url.searchParams.get('tenantId')).toBe(tenant);
      if (path.endsWith('/settings')) {
        if (request.method() === 'PUT') saved = request.postDataJSON();
        json = saved;
      } else if (path.endsWith('/test')) {
        if (reject) return route.fulfill({ status: 502, json: {} });
        json = { success: true };
      } else if (request.method() === 'DELETE') {
        added = false;
        return route.fulfill({ status: 204 });
      } else if (request.method() === 'POST') {
        added = true;
        json = hook;
      } else json = added ? [hook] : [];
    }
    return route.fulfill({ json });
  });
  await page.goto('/configuration');
  const panel = page.getByRole('region', { name: 'Alert notifications' });
  await panel.getByLabel('email', { exact: true }).check();
  await panel.getByLabel('Alert recipients').fill('qa@example.invalid');
  await panel.getByText('Save alert settings').click();
  await expect(panel.getByText('Alert settings saved.')).toBeVisible();
  await panel.getByLabel('Webhook name').fill('Ops');
  await panel.getByLabel('Webhook URL').fill('https://example.invalid/private');
  await panel.getByText('Add webhook').click();
  await expect(panel.getByLabel('Webhook URL')).toHaveValue('');
  await page.reload();
  await expect(panel.getByLabel('Alert recipients')).toHaveValue('qa@example.invalid');
  await panel.getByLabel('Test Ops').click();
  await expect(panel.getByRole('alert')).toHaveText('Webhook test failed.');
  reject = false;
  await panel.getByLabel('Test Ops').click();
  await expect(panel.getByText('Webhook accepted the test.')).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await panel.getByLabel('Remove Ops').click();
  await expect(panel.getByText('Webhook removed.')).toBeVisible();
  await expect(panel.getByLabel('Test Ops')).toHaveCount(0);
});
