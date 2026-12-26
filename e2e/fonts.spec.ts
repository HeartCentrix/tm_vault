import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';

test('the fonts come with the app: its own security header lets nothing in from outside', async ({ page, baseURL }) => {
  expect(readFileSync(new URL('../security-headers.conf', import.meta.url), 'utf8')).toContain(`Content-Security-Policy "default-src 'self';`);
  const asked: string[] = [];
  page.on('request', r => asked.push(r.url()));
  await page.route('**/api/**', route => route.fulfill({ status: 401, json: {} }));
  await page.goto('/signin');
  await expect(page.locator('.auth-card')).toBeVisible();
  const loaded = await page.evaluate(() => Promise.all(['300 16px "DM Sans"', '400 16px "DM Sans"', '500 16px "DM Sans"', '600 16px "DM Sans"',
    '500 16px "Playfair Display"', '700 16px "Playfair Display"', 'italic 400 16px "Playfair Display"']
    .map(async font => [font, (await document.fonts.load(font, 'Aż').catch(() => [])).length])));
  await page.screenshot({ path: test.info().outputPath('signin.png') });
  expect.soft(asked.filter(url => !url.startsWith(baseURL!))).toEqual([]); // no other site, no data: address
  expect.soft(loaded.filter(([, faces]) => faces !== 2)).toEqual([]); // latin and latin-ext
  expect(new Set(asked.filter(url => url.includes('.woff2'))).size).toBe(6);
});
