import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { captureDownload } from './captureDownload';
import { fixture, routePath, snapshot } from './chatFixture';

import { archive, job, path } from './chatArtifact';

test('single-thread HTML export probes then downloads the selected conversation', async ({ page }) => {
  const requests = await fixture(page);
  let probes = 0;
  await page.route(`**/exports/chat/${job}`, route => route.fulfill({
    contentType: 'text/event-stream',
    body: `event: complete\ndata: ${JSON.stringify({ url: path, sizeBytes: archive.length })}\n\n`,
  }));
  await page.route(`**${path}*`, route => {
    const probe = new URL(route.request().url()).searchParams.get('probe') === 'true';
    if (probe) probes++;
    return route.fulfill({
      headers: { 'Content-Disposition': 'attachment; filename="thread.zip"' },
      contentType: 'application/zip', body: probe ? Buffer.alloc(0) : archive,
    });
  });
  await page.goto(routePath);
  const thread = page.locator('.folder-item.has-check').nth(1);
  await thread.locator('.folder-name-btn').click();
  await expect(page.locator('.chat-item-text')).toContainText('Message from chat-b');
  await thread.locator('input.folder-check').check();
  await page.locator('.recovery-toolbar-btn-download').click();
  await page.getByRole('radio', { name: /Export as HTML/ }).check();
  const download = await captureDownload(page, () => page.locator('.btn-download').click());
  const submitted = requests.filter(r => r.path.endsWith('/exports/chat'));
  expect(submitted).toHaveLength(1);
  expect(submitted[0].body).toMatchObject({
    chatId: 'chat-b', itemIds: [], snapshotIds: [snapshot], exportFormat: 'HTML',
  });
  expect(probes).toBe(1);
  expect(new URL(download.url()).pathname).toBe(path);
  expect(new URL(download.url()).search).toBe('');
  expect(download.suggestedFilename()).toBe('thread.zip');
  expect(await readFile(await download.path())).toEqual(archive);
});
