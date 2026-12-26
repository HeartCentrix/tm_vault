import { test, expect, type Page } from '@playwright/test';
import { child, fixture, routePath, snapshot } from './chatFixture';

test.use({ viewport: { width: 1600, height: 850 } });
const archive = '30000000-0000-0000-0000-000000000009';
const list = (content: object[]) => ({ content, total: content.length, totalElements: content.length, totalPages: 1, size: 50, number: 1, page: 1, hasMore: false });
const raw = { subject: 'Lease signed', bodyPreview: 'All done', body: { content: 'The lease is signed.', contentType: 'text' },
  from: { emailAddress: { name: 'Sam Sender', address: 'sam@example.invalid' } }, receivedDateTime: '2020-01-02T10:00:00Z' };
const row = (id: string, status?: string) => ({ id, snapshotId: archive, externalId: id, itemType: 'ARCHIVE_ITEM', name: `Archived ${id}`, folderPath: 'Top',
  contentSize: 10, isDeleted: false, createdAt: '2026-12-01T10:00:00Z', metadata: { raw: status === 'enriched' ? raw : {}, enrich_status: status, kind: 'Email' } });

async function open(page: Page, status: Record<string, string | undefined>) {
  const calls = { list: 0, detail: [] as string[] };
  await fixture(page);
  const point = (id: string) => ({ snapshotId: id, childResourceId: child, itemCount: 2, bytesTotal: 10, createdAt: '2026-12-01T10:00:00Z' });
  await page.route('**/content-snapshots**', route => route.fulfill({ json: { resourceId: '20000000-0000-0000-0000-000000000001', snapshotCount: 1,
    byContent: { mail: point(snapshot), archive: point(archive), chats: null, contacts: null, calendar: null, onedrive: null } } }));
  await page.route('**/snapshots/folders**', route => route.fulfill({ json: list([{ path: 'Top', count: 2 }]) }));
  await page.route('**/snapshots/*/mail**', route => {
    const mine = route.request().url().includes('source=archive');
    if (mine) calls.list++;
    return route.fulfill({ json: list(mine ? Object.entries(status).map(([id, s]) => row(id, s)) : []) });
  });
  await page.route('**/items/*', route => {
    const id = new URL(route.request().url()).pathname.split('/').at(-1)!;
    calls.detail.push(id);
    return route.fulfill({ json: { ...row(id, status[id]), name: status[id] === 'enriched' ? raw.subject : `Archived ${id}` } });
  });
  await page.goto(routePath.replace('tab=chats', 'tab=mail'));
  await page.locator('.archive-folder-item').first().click();
  await expect(page.locator('.email-item-row')).toHaveCount(Object.keys(status).length);
  return calls;
}
const rowOf = (page: Page, id: string) => page.locator('.email-item-row').filter({ hasText: `Archived ${id}` });

test('an archive item that cannot be shown says so, in the list and in the panel', async ({ page }) => {
  const calls = await open(page, { a: 'failed', b: 'enriched' });
  await expect(rowOf(page, 'a').getByText('No preview')).toBeVisible();
  await expect(page.getByText('Processing')).toHaveCount(0);
  await rowOf(page, 'a').click();
  await expect(page.getByRole('heading', { name: 'No preview available' })).toBeVisible();
  await expect(page.locator('.archive-processing-preview')).toContainText('fully backed up and can be restored');
  await expect(page.getByText('Preparing preview')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('failed.png') });
  await page.waitForTimeout(6500);
  expect(calls.detail).toEqual([]); // nothing left to wait for, nothing asked
});

test('"Processing" ends by itself while the page is open, in the list and in the panel', async ({ page }) => {
  const status: Record<string, string | undefined> = { a: undefined, b: 'pending' };
  const calls = await open(page, status);
  await rowOf(page, 'a').click();
  await expect(page.getByRole('heading', { name: 'Preparing preview' })).toBeVisible();
  await expect(page.locator('.archive-processing-pill')).toHaveCount(2);
  await rowOf(page, 'b').getByRole('checkbox').check();
  Object.assign(status, { a: 'enriched', b: 'failed' });
  await expect(page.locator('.email-item-row').filter({ hasText: 'Lease signed' })).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.email-item-row')).toHaveCount(2);
  await expect(page.getByText('The lease is signed.')).toBeVisible();
  await expect(rowOf(page, 'b').getByText('No preview')).toBeVisible();
  await expect(page.getByText('Processing', { exact: true })).toHaveCount(0);
  await expect(rowOf(page, 'b').getByRole('checkbox')).toBeChecked();
  expect(calls.list).toBe(1); // the list is not read again: that would queue the conversion again
});
