import { expect, test } from '@playwright/test';

test.use({ baseURL: process.env.E2E_URL || 'http://127.0.0.1:5189', actionTimeout: 5000 });
const tenant = { id: '10000000-0000-0000-0000-000000000001', type: 'M365', displayName: 'Example long tenant name' };
const user = { id: 'qa', roles: ['SUPER_ADMIN'] };

test.beforeEach(async ({ page }) => {
  await page.addInitScript(u => localStorage.setItem('user', JSON.stringify(u)), user);
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    let json: unknown = { items: [], item_number: 0 };
    if (path.endsWith('/auth/me')) json = user;
    if (path.endsWith('/health')) json = { status: 'healthy', components: {} };
    if (path.endsWith('/tenants')) json = [tenant];
    if (path.endsWith(tenant.id)) json = tenant;
    if (path.endsWith('/policies') || path.endsWith('/webhooks')) json = [];
    if (path.endsWith('/notifications/settings')) json = { recipients: [], alertThresholds: {} };
    return route.fulfill({ json });
  });
});

test('compact navigation supports dismissal, routing and desktop resize', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/tenants');
  const open = page.getByLabel('Open navigation');
  const drawer = page.getByRole('dialog', { name: 'Main navigation' });
  await open.click();
  await expect(drawer).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
  await open.click();
  await drawer.getByRole('link', { name: 'Configuration' }).click();
  await expect(drawer).toBeHidden();
  await expect(page.locator('.configuration-page')).toBeVisible();
  await page.locator('.header .selector-btn').click();
  const picker = page.locator('.header .dropdown-menu');
  await expect(picker).toBeVisible();
  expect(await picker.evaluate(el => el.getBoundingClientRect().right)).toBeLessThanOrEqual(360);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(open).toHaveCount(0);
  await expect(page.locator('.sidebar')).toBeVisible();
  await expect(page.locator('main')).toHaveCSS('margin-left', '220px');
});

test('phone and tablet constrain wide data to local scroll regions', async ({ page }) => {
  const service = `/tenants/${tenant.id}/m365/protection`;
  for (const [path, selector] of [
    ['/tenants', '.tenants-table'], ['/configuration', '.notification-settings'],
    ['/activity', '.activity-page'], [service, '.protection-page'],
    ['/health', '.health-page'], [service.replace('protection', 'overview'), '.overview-page'],
    [service + '/recovery', '.recovery-page'], [service + '/settings', '.settings-page'],
  ]) {
    await page.goto(path);
    await expect(page.locator(selector).first()).toBeVisible({ timeout: 4000 });
    for (const width of [320, 768]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(page.getByLabel('Open navigation')).toBeVisible();
      const result = await page.evaluate(() => {
        const offenders = [...document.querySelectorAll('main *')].filter(el =>
          el.getBoundingClientRect().right > innerWidth + 1 &&
          !el.closest('.tenants-table-container,.activity-table-container,.service-nav'));
        return [document.documentElement.scrollWidth, offenders.slice(0, 5).map(el => el.className)];
      });
      expect.soft(result[0], path + ' ' + JSON.stringify(result)).toBe(width);
    }
  }
});
