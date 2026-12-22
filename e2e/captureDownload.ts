import type { Page } from '@playwright/test';

// An already prepared export can start downloading before the click resolves.
export async function captureDownload(page: Page, trigger: () => Promise<void>) {
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 120_000 }),
    trigger(),
  ]);
  const failure = await download.failure();
  if (failure) throw new Error(`Export download failed: ${failure}`);
  return download;
}
