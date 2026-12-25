import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { captureDownload } from './captureDownload';

test('an immediate download is captured before the trigger resolves', async ({ page }) => {
  await page.setContent('<a download="thread.html" href="data:text/html,Planning">Export</a>');
  const download = await captureDownload(page, async () => {
    const completed = page.waitForEvent('download');
    await page.getByText('Export').click();
    await completed;
  });
  expect(download.suggestedFilename()).toBe('thread.html');
  expect(await readFile(await download.path(), 'utf8')).toBe('Planning');
});
