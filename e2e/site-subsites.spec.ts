import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';

const origin = process.env.E2E_URL || 'http://127.0.0.1:5191';
test.use({ channel: 'chrome', baseURL: origin, viewport: { width: 1360, height: 800 } });

const tenant = '10000000-0000-0000-0000-000000000001';
const resource = '20000000-0000-0000-0000-000000000009';
const snapshot = '30000000-0000-0000-0000-000000000009';
const recovery = `/tenants/${tenant}/m365/protection/recovery?resourceId=${resource}`;

interface Row { id: string; name: string; itemType: string; folderPath: string; contentSize: number; metadata: Record<string, unknown> }
interface Site { external_id: string; name: string; rows: Row[] }
// A real backup of a small test site with the sites top, Projects, Projects/Archive, Finance, Finance/Archive.
const nested: Site = JSON.parse(readFileSync(new URL('./nested-site.json', import.meta.url), 'utf8'));
const label = (path: string) => path.split('/lists')[0];

async function serve(page: Page, site: Site) {
  const calls: Array<{ path: string; method: string; query: URLSearchParams;
    body: { folderPaths?: string[]; itemIds?: string[]; excludedItemIds?: string[] } }> = [];
  await page.addInitScript(() => localStorage.setItem('user', JSON.stringify({
    id: 'synthetic-qa', email: 'qa@example.invalid', roles: ['SUPER_ADMIN'] })));
  await page.route('**/api/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const [path, q] = [url.pathname, url.searchParams];
    const headers = { 'Access-Control-Allow-Origin': new URL(origin).origin,
      'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': 'content-type,idempotency-key' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    calls.push({ path, method: request.method(), query: q, body: request.postDataJSON() });
    const [pageNo, size] = [Number(q.get('page') || 1), Number(q.get('size') || 50)];
    const slice = <T,>(all: T[]) => all.slice((pageNo - 1) * size, pageNo * size);
    let data: unknown = {};
    if (path.endsWith('/tenants')) data = [{ id: tenant, displayName: 'Synthetic tenant', type: 'M365', status: 'ACTIVE' }];
    else if (path.includes('/tenants/')) data = { id: tenant, displayName: 'Synthetic tenant', type: 'M365', status: 'ACTIVE' };
    else if (path.endsWith('/auth/me')) data = { id: 'synthetic-qa', email: 'qa@example.invalid', roles: ['SUPER_ADMIN'] };
    else if (path.endsWith('/with-backups')) data = { items: [{ id: resource, tenant_id: tenant, kind: 'sharepoint_site',
      provider: 'm365', external_id: site.external_id, name: site.name, data: {}, storage_bytes: 100 }] };
    else if (path.endsWith('/storage-summary')) data = { resourceId: resource, subtreeSize: 100, totalBytes: 100,
      deltas: { week: 0, month: 0, year: 0 }, dailySeries: [] };
    else if (path.endsWith('/content-snapshots')) data = { resourceId: resource, snapshotCount: 1, byContent: {} };
    else if (path.endsWith('/snapshots/folders')) {
      const counts = new Map<string, number>();
      for (const r of site.rows) if (r.itemType !== 'SHAREPOINT_LIST') counts.set(r.folderPath, (counts.get(r.folderPath) ?? 0) + 1);
      const all = [...counts].sort().map(([p, count]) => ({ path: p, count }));
      data = { content: slice(all), total: all.length, page: pageNo, size, hasMore: pageNo * size < all.length };
    } else if (path.endsWith('/files')) {
      const [folder, type] = [q.get('folder'), q.get('item_type')];
      const all = site.rows.filter(r => (!type || r.itemType === type) && (!folder || r.folderPath === folder
        || (q.get('recursive') === 'true' && r.folderPath.startsWith(folder + '/'))));
      data = { content: slice(all), totalElements: all.length, totalPages: Math.max(1, Math.ceil(all.length / size)), size, number: pageNo };
    } else if (path.endsWith('/snapshots')) data = { content: [{ id: snapshot, resourceId: resource, createdAt: '2026-12-25T10:00:00Z',
      size: 100, status: 'COMPLETED', type: 'FULL', itemCount: site.rows.length }], totalElements: 1, totalPages: 1, size: 20, number: 1 };
    else if (path.includes('/snapshots/')) data = { content: [], totalElements: 0, totalPages: 1, size, number: pageNo };
    else if (path.includes('/activity')) data = { items: [], total: 0 };
    else if (request.method() === 'POST') data = { jobId: '40000000-0000-0000-0000-000000000001', status: 'QUEUED' };
    return route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify(data) });
  });
  return calls;
}

const folder = (page: Page, name: string) => page.locator('.od-row-folder').filter({ has: page.getByText(name, { exact: true }) });
const names = async (page: Page) => page.locator('.od-row-folder .od-row-name').allTextContents();
const crumbs = async (page: Page) => (await page.locator('.od-breadcrumb').innerText()).replace(/\s+/g, ' ').trim();
const itemsUnder = (site: Site, prefix: string) => site.rows.filter(r => r.itemType !== 'SHAREPOINT_LIST' && r.folderPath.startsWith(prefix)).length;

test('the subsites of a backup are on the page, at any depth, with their files', async ({ page }) => {
  await serve(page, nested);
  await page.goto(recovery);
  await expect(folder(page, 'Projects').getByText('subsite', { exact: true })).toBeVisible();
  await expect(folder(page, 'Finance').getByText('subsite', { exact: true })).toBeVisible();
  await expect(folder(page, 'tmv-shape-list-top')).toHaveCount(1);
  await expect(folder(page, 'tmv-shape-list-Projects')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('root.png') });

  await folder(page, 'Projects').click();
  await expect(folder(page, 'tmv-shape-list-Projects')).toHaveCount(1);
  expect(await crumbs(page)).toBe('Site content / Projects');
  await page.screenshot({ path: test.info().outputPath('projects.png') });

  await folder(page, 'Archive').click();
  await expect(folder(page, 'tmv-shape-list-Projects-Archive')).toHaveCount(1);
  await expect(folder(page, 'tmv-shape-list-Finance-Archive')).toHaveCount(0);
  expect(await crumbs(page)).toBe('Site content / Projects / Archive');
  await page.screenshot({ path: test.info().outputPath('projects-archive.png') });

  await folder(page, 'Documents').click();
  await expect(page.locator('.od-row-name', { hasText: 'tmv-shape-Projects-Archive.txt' })).toBeVisible();
  expect(await crumbs(page)).toBe('Site content / Projects / Archive / Documents');

  await page.locator('.od-breadcrumb').getByRole('button', { name: 'Projects', exact: true }).click();
  await expect(folder(page, 'tmv-shape-list-Projects')).toHaveCount(1);
  await page.locator('.od-breadcrumb').getByRole('button', { name: 'Site content' }).click();
  await expect(folder(page, 'tmv-shape-list-top')).toHaveCount(1);
});

test('a ticked subsite restores all of it, nothing beside it, and no list row as an item', async ({ page }) => {
  const calls = await serve(page, nested);
  await page.goto(recovery);
  const before = calls.length;
  await folder(page, 'Projects').getByRole('checkbox').check();
  await expect(folder(page, 'Finance').getByRole('checkbox')).not.toBeChecked();
  const count = itemsUnder(nested, 'Projects/');
  await expect(folder(page, 'Projects').getByRole('checkbox')).toHaveAttribute('title', new RegExp(`^Select all ${count} items`));
  await expect(page.getByRole('button', { name: new RegExp(`\\(${count}\\)|${count} `) }).first()).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('ticked.png') });
  expect(calls.slice(before).filter(c => c.path.includes('/snapshots'))).toEqual([]);

  await page.getByRole('button', { name: /recover/i }).first().click();
  await page.locator('.modal-content').getByRole('button', { name: /recover|restore/i }).last().click();
  await expect.poll(() => calls.filter(c => c.method === 'POST').length).toBeGreaterThan(0);
  const sent = calls.find(c => c.method === 'POST')!.body;
  expect(sent.folderPaths).toEqual(['Projects']);
  expect(sent.itemIds ?? []).toEqual([]);
  expect([...sent.excludedItemIds!].sort()).toEqual(nested.rows.filter(r => r.itemType === 'SHAREPOINT_LIST'
    && label(r.folderPath).split('/')[0] === 'Projects').map(r => r.id).sort());
});

test('the header box takes the whole page, subsites included', async ({ page }) => {
  await serve(page, nested);
  await page.goto(recovery);
  const all = itemsUnder(nested, '');
  await expect(folder(page, 'Projects')).toBeVisible();
  const box = page.locator('.od-table-head').getByRole('checkbox');
  await expect(box).toHaveAttribute('title', new RegExp(`^Select all ${all} items`));
  await box.check();
  for (const one of await page.locator('.od-row-folder').getByRole('checkbox').all()) {
    if (await one.isEnabled()) await expect(one).toBeChecked();
  }
  await box.uncheck();
  await expect(folder(page, 'Projects').getByRole('checkbox')).not.toBeChecked();
});

test('a site without subsites: same page, same requests', async ({ page }) => {
  const top = { ...nested, rows: nested.rows.filter(r => !/^(Projects|Finance)(\/|$)/.test(r.folderPath)) };
  const calls = await serve(page, top);
  await page.goto(recovery);
  await expect(folder(page, 'Documents')).toBeVisible();
  expect(await names(page)).toEqual(top.rows.filter(r => r.itemType === 'SHAREPOINT_LIST').map(r => r.name).sort((a, b) => a.localeCompare(b)));
  await expect(page.getByText('subsite', { exact: true })).toHaveCount(0);
  await expect(page.locator('.od-count')).toHaveText(/^\d+ folders, 0 items$/);
  expect(calls.filter(c => /\/(files|folders)$/.test(c.path) && c.query.get('item_type') !== 'EMAIL').map(c => `${c.path.split('/').pop()}?${c.query}`))
    .toEqual(['files?page=1&size=200&item_type=SHAREPOINT_LIST', `folders?snapshot_id=${snapshot}&page=1&size=500`]);
  await folder(page, 'Documents').getByRole('checkbox').check();
  await page.screenshot({ path: test.info().outputPath('no-subsites.png') });
  await page.getByRole('button', { name: /recover/i }).first().click();
  await page.locator('.modal-content').getByRole('button', { name: /recover|restore/i }).last().click();
  await expect.poll(() => calls.filter(c => c.method === 'POST').length).toBeGreaterThan(0);
  const sent = calls.find(c => c.method === 'POST')!.body;
  expect(sent.folderPaths).toEqual([`${label(top.rows[0].folderPath)}/lists/Documents`]);
  expect(sent.excludedItemIds).toBeUndefined();
});

test('600 subsites with 100,000 folders: no request per subsite, the page answers', async ({ page }) => {
  test.setTimeout(120_000);
  const list = (site: string, web: string): Row => ({ id: `list-${web}`, name: 'Documents', itemType: 'SHAREPOINT_LIST',
    folderPath: `${site}/lists`, contentSize: 0, metadata: { site_id: `h/c/${web}`, web_url: `https://h/sites/x/${web}/Documents` } });
  const big: Site = { external_id: 'h/c/main', name: 'Big', rows: [list('Big', 'main')] };
  for (let s = 0; s < 600; s++) {
    big.rows.push(list(`Site ${s}`, `w${s}`));
    for (let d = 0; d < 167; d++) big.rows.push({ id: `f-${s}-${d}`, name: 'a.txt', itemType: 'FILE', contentSize: 1,
      folderPath: `Site ${s}/lists/Documents/Folder ${d}`, metadata: {} });
  }
  const calls = await serve(page, big);
  await page.goto(recovery);
  await expect(folder(page, 'Site 599')).toBeVisible({ timeout: 90_000 });
  // 601 list rows by 200, 100,200 folders by 500: what the page asked for before.
  expect(calls.filter(c => c.path.endsWith('/files')).length).toBeLessThanOrEqual(8);
  const reads = calls.filter(c => /\/(files|folders)$/.test(c.path)).length;
  await folder(page, 'Site 599').getByRole('checkbox').check();
  const t = Date.now();
  const box = page.locator('.od-table-head').getByRole('checkbox');
  await box.click();
  await expect(box).toBeChecked();
  expect(Date.now() - t).toBeLessThan(5000);
  await folder(page, 'Site 0').click();
  await expect(folder(page, 'Documents')).toBeVisible();
  expect(calls.filter(c => /\/(files|folders)$/.test(c.path)).length).toBe(reads);
});
