import { test, expect, type Page } from '@playwright/test';

const origin = process.env.E2E_URL || 'http://127.0.0.1:5191';
test.use({ channel: 'chrome', baseURL: origin, viewport: { width: 1360, height: 850 } });

const tenant = '10000000-0000-0000-0000-000000000001';
const resource = '20000000-0000-0000-0000-000000000001';
const child = '20000000-0000-0000-0000-000000000002';
const snapshot = '30000000-0000-0000-0000-000000000001';
const CARD = 'application/vnd.microsoft.card.';
const message = (id: string, text: string, attachments: object[]) => ({ id, snapshotId: snapshot, externalId: id,
  itemType: 'TEAMS_CHAT_MESSAGE', name: 'Build bot', chatId: 'chat-a', sender: 'Build bot', chatTopic: 'Planning', body: text,
  bodyContentType: 'html', folderPath: 'chats/Planning', contentSize: 10, isDeleted: false, createdAt: '2026-11-01T10:00:00Z',
  metadata: { chatId: 'chat-a', raw: { body: { content: text, contentType: 'html' }, attachments } } });
const evil = '<img src=x onerror="window.hacked=1"><script>window.hacked=1</script>';
const messages = [
  message('m1', '<attachment id="a"></attachment>', [{ id: 'a', name: null, contentType: `${CARD}adaptive`, content: JSON.stringify({
    body: [{ type: 'TextBlock', text: 'Build 7 failed' }, { type: 'FactSet', facts: [{ title: 'Branch', value: 'dev' }] }, { type: 'Image', url: 'https://tracker.example/p.png' }],
    actions: [{ type: 'Action.OpenUrl', title: 'Open log', url: 'https://ci.example.com/7' }, { type: 'Action.OpenUrl', title: 'Bad', url: 'javascript:window.hacked=1' }] }) }]),
  message('m2', '<attachment id="b"></attachment>', [{ id: 'b', contentType: `${CARD}hero`, content: JSON.stringify({ title: `Nice${evil}`, text: '&lt;img src=x onerror=window.hacked=1&gt;' }) }]),
  message('m3', '<attachment id="c"></attachment>', [{ id: 'c', contentType: `${CARD}adaptive`, content: '{broken' }]),
  message('m4', '<attachment id="d"></attachment>', [{ id: 'd', name: 'ab12-guid', contentType: `${CARD}fluidEmbedCard`, content: '{}' }]),
  message('m5', '', []),
];

async function serve(page: Page) {
  const outside: string[] = [];
  page.on('request', r => { if (/\.example/.test(r.url())) outside.push(r.url()); });
  await page.addInitScript(() => localStorage.setItem('user', JSON.stringify({ id: 'qa', email: 'qa@example.invalid', roles: ['SUPER_ADMIN'] })));
  await page.route('**/api/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const headers = { 'Access-Control-Allow-Origin': new URL(origin).origin, 'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'content-type,idempotency-key' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    let data: unknown = {};
    if (path.endsWith('/tenants')) data = [{ id: tenant, displayName: 'Synthetic tenant', type: 'M365', status: 'ACTIVE' }];
    else if (path.includes('/tenants/')) data = { id: tenant, displayName: 'Synthetic tenant', type: 'M365', status: 'ACTIVE' };
    else if (path.endsWith('/auth/me')) data = { id: 'qa', email: 'qa@example.invalid', roles: ['SUPER_ADMIN'] };
    else if (path.endsWith('/with-backups')) data = { items: [{ id: resource, tenant_id: tenant, kind: 'entra_user', provider: 'm365',
      name: 'Synthetic person', email: 'person@example.invalid', data: {}, storage_bytes: 100 }] };
    else if (path.endsWith('/content-snapshots')) data = { resourceId: resource, snapshotCount: 1, byContent: { chats: { snapshotId: snapshot,
      childResourceId: child, itemCount: 5, bytesTotal: 100, createdAt: '2026-11-01T10:00:00Z' }, mail: null, contacts: null, calendar: null, onedrive: null, archive: null } };
    else if (path.endsWith('/storage-summary')) data = { resourceId: resource, subtreeSize: 100, totalBytes: 100, deltas: { week: 0, month: 0, year: 0 }, dailySeries: [] };
    else if (path.endsWith('/snapshots')) data = { content: [{ id: snapshot, resourceId: child, createdAt: '2026-11-01T10:00:00Z', size: 100,
      status: 'COMPLETED', type: 'FULL', itemCount: 5 }], totalElements: 1, totalPages: 1, size: 20, number: 1 };
    else if (path.endsWith('/chats/groups')) data = { content: [{ chatId: 'chat-a', displayName: 'Planning', folderPath: 'chats/Planning', count: 5 }],
      total: 1, page: 1, size: 500, hasMore: false };
    else if (path.endsWith('/chats')) data = { content: messages, totalElements: 5, totalPages: 1, size: 50, number: 1 };
    else if (path.endsWith('/m4/attachments')) data = [{ id: 'd', name: 'ab12-guid', size: 0, contentType: `${CARD}fluidEmbedCard`, isInline: false, resolved: false, sourceUrl: null }];
    else if (path.endsWith('/attachments')) data = [{ id: 'x', name: 'guid-of-a-card', size: 0, contentType: `${CARD}adaptive`, isInline: false, resolved: false, sourceUrl: null }];
    return route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify(data) });
  });
  await page.goto(`/tenants/${tenant}/m365/protection/recovery?resourceId=${resource}&tab=chats`);
  return outside;
}

test('a message that is only a card shows the card\'s text; nothing in it runs or loads', async ({ page }) => {
  const outside = await serve(page);
  await page.locator('.folder-item.has-check .folder-name-btn').first().click();
  await expect(page.locator('.chat-item-row')).toHaveCount(5);
  const all = page.locator('.chat-item-row');
  const first = all.filter({ hasText: 'Build 7 failed' });
  await expect(first).toContainText('Branch: dev');
  await expect(first.getByRole('link')).toHaveCount(1);
  await expect(first.getByRole('link')).toHaveAttribute('href', 'https://ci.example.com/7');
  await expect(first).toContainText('[Bad]');
  await expect(first).not.toContainText('no message content');
  await expect(first).not.toContainText('guid-of-a-card');
  await expect(all.filter({ hasText: 'Nice' })).toContainText('<img src=x onerror=window.hacked=1>');
  await expect(all.filter({ hasText: 'Loop component' })).toHaveCount(1);
  await expect(page.getByText('ab12-guid')).toHaveCount(0);
  await expect(page.locator('.chat-card-label')).toHaveCount(3);
  await expect(page.getByText('(no message content)')).toHaveCount(1);
  await page.screenshot({ path: test.info().outputPath('cards.png') });
  expect(await page.evaluate(() => (window as unknown as { hacked?: number }).hacked)).toBeUndefined();
  expect(outside).toEqual([]);
});
