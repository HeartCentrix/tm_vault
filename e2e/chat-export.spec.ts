import { captureDownload } from './captureDownload';
import { baseURL } from './origin';
import { test, expect } from '@playwright/test';

test('single-thread chat export HTML', async ({ page }) => {
  await page.goto(baseURL);
  await page.fill('[name=email]', process.env.E2E_USER!);
  await page.fill('[name=password]', process.env.E2E_PASS!);
  await page.click('button[type=submit]');
  await page.click('a:has-text("Recovery")');
  await page.click('text=Akshat Verma | Amit Mishra');
  await page.locator('.folder-item.has-check:has-text("Akshat Verma | Amit Mishra") input.folder-check').check();
  await page.click('button:has-text("Download")');
  await page.click('label:has-text("Export as HTML") input');
  const dl = await captureDownload(page, () => page.click('button.btn-download'));
  expect(dl.suggestedFilename()).toMatch(/\.zip$/i);
});
