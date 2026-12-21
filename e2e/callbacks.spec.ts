import { expect, test } from '@playwright/test';

test.use({ baseURL: process.env.E2E_URL || 'http://127.0.0.1:5189', actionTimeout: 5000 });

test('callback errors survive URL cleanup without submitting a code', async ({ page }) => {
  const posts: string[] = [];
  await page.route('**/api/**', route => {
    if (route.request().method() === 'POST') posts.push(new URL(route.request().url()).pathname);
    return route.fulfill({ status: 403, json: {} });
  });
  for (const [path, expected] of [
    ['/auth/callback#error=cancelled', 'Microsoft login error: cancelled'],
    ['/signin?error=cancelled', 'Microsoft login error: cancelled'],
    ['/azure-datasource-callback#error=cancelled', 'Connection error: cancelled'],
    ['/datasource-callback?admin_consent=False', 'Admin consent was not granted'],
    ['/power-bi-callback?tenantId=example#error=cancelled', 'Power BI connection error: cancelled'],
    ['/power-bi-callback?tenantId=example', 'Missing authorization code'],
  ]) {
    await page.goto(path);
    await expect(page.getByText(expected, { exact: false })).toBeVisible();
    await expect.poll(() => page.evaluate(() => location.search + location.hash)).toBe('');
  }
  expect(posts).toEqual([]);
});

for (const path of ['/auth/callback#code=synthetic', '/signin?code=synthetic']) {
  test(`StrictMode exchanges a single code at ${path.split(/[?#]/)[0]}`, async ({ page }) => {
    let submissions = 0;
    await page.route('**/api/**', route => {
      if (route.request().method() === 'POST') {
        submissions++;
        return route.fulfill({ status: 400, json: { detail: 'Synthetic refusal' } });
      }
      return route.fulfill({ status: 403, json: {} });
    });
    await page.goto(path);
    await expect(page.getByText(/Authentication failed: Synthetic refusal/)).toBeVisible();
    expect(await page.evaluate(() => location.search + location.hash)).toBe('');
    expect(submissions).toBe(1);
  });
}
