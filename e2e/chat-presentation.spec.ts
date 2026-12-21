import { test, expect, type Page } from '@playwright/test';

test.use({ channel: 'chrome', baseURL: process.env.E2E_URL || 'http://127.0.0.1:5178' });

const tenant = '10000000-0000-0000-0000-000000000001';
const resource = '20000000-0000-0000-0000-000000000001';
const child = '20000000-0000-0000-0000-000000000002';
const snapshot = '30000000-0000-0000-0000-000000000001';
const routePath = `/tenants/${tenant}/m365/protection/recovery?resourceId=${resource}&tab=chats`;

async function fixture(page: Page, { many = false, holdChatA, holdOlder }: { many?: boolean; holdChatA?: Promise<void>; holdOlder?: Promise<void> } = {}) {
  const requests: Array<{ path: string; method: string; body: Record<string, unknown> | null; query: URLSearchParams }> = [];
  await page.addInitScript(() => {
    localStorage.setItem('user', JSON.stringify({ id: 'qa-user', email: 'qa@example.invalid',
      name: 'Synthetic QA', roles: ['SUPER_ADMIN'] }));
  });
  await page.route('**/api/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const body = request.postDataJSON();
    requests.push({ path, method: request.method(), body, query: url.searchParams });
    const headers = { 'Access-Control-Allow-Origin': new URL(process.env.E2E_URL || 'http://127.0.0.1:5178').origin,
      'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': 'content-type,idempotency-key' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    let data: unknown = {};
    let status = 200;
    if (path.endsWith('/tenants')) data = [{ id: tenant, displayName: 'Synthetic tenant', display_name: 'Synthetic tenant', type: 'M365', status: 'ACTIVE' }];
    else if (path.includes('/tenants/')) data = { id: tenant, displayName: 'Synthetic tenant', display_name: 'Synthetic tenant', type: 'M365', status: 'ACTIVE' };
    else if (path.endsWith('/auth/me')) data = { id: 'qa-user', email: 'qa@example.invalid', roles: ['SUPER_ADMIN'] };
    else if (path.endsWith('/with-backups')) data = { items: [{ id: resource, tenant_id: tenant,
      kind: 'entra_user', provider: 'm365', name: 'Synthetic person', email: 'person@example.invalid',
      data: {}, storage_bytes: 100, snapshot_count: 1, total_items: 2 }] };
    else if (path.endsWith('/content-snapshots')) data = { resourceId: resource, snapshotCount: 1,
      byContent: { chats: { snapshotId: snapshot, childResourceId: child, itemCount: 2,
        bytesTotal: 100, createdAt: '2026-11-01T10:00:00Z' }, mail: null, contacts: null,
        calendar: null, onedrive: null, archive: null } };
    else if (path.endsWith('/storage-summary')) data = { resourceId: resource, subtreeSize: 100,
      totalBytes: 100, deltas: { week: 0, month: 0, year: 0 }, dailySeries: [] };
    else if (path.endsWith('/snapshots')) data = { content: [{ id: snapshot, resourceId: child,
      createdAt: '2026-11-01T10:00:00Z', size: 100, status: 'COMPLETED', type: 'FULL', itemCount: 2 }],
      totalElements: 1, totalPages: 1, size: 20, number: 1 };
    else if (path.endsWith('/chats/groups')) {
      const groups = many
        ? Array.from({ length: 501 }, (_, index) => ({ chatId: `chat-${index}`,
          displayName: index === 0 || index === 500 ? 'Planning' : `Conversation ${index}`,
          folderPath: index === 0 || index === 500 ? 'chats/Planning' : `chats/Conversation ${index}`, count: 1 }))
        : ['chat-a', 'chat-b'].map(chatId => ({ chatId, displayName: 'Planning', folderPath: 'chats/Planning', count: 2 }));
      const pageNumber = Number(url.searchParams.get('page') || 1);
      const size = Number(url.searchParams.get('size') || 500);
      data = { content: groups.slice((pageNumber - 1) * size, pageNumber * size),
        total: groups.length, page: pageNumber, size, hasMore: pageNumber * size < groups.length };
    } else if (path.endsWith('/chats')) {
      const chatId = url.searchParams.get('chatId');
      const paged = chatId === 'chat-a' && !!holdOlder;
      if (paged && url.searchParams.get('page') === '2') await holdOlder;
      if (chatId === 'chat-a' && holdChatA) await holdChatA;
      if (!chatId && url.searchParams.has('folder')) {
        data = { detail: { error: 'AMBIGUOUS_CHAT_PATH' } }; status = 400;
      } else {
        const id = chatId || (many ? 'chat-0' : 'chat-a');
        const older = paged && url.searchParams.get('page') === '2';
        const messageId = older ? 'older-message' : `message-${id}`;
        data = { content: [{ id: messageId, snapshotId: snapshot, externalId: messageId,
          itemType: 'TEAMS_CHAT_MESSAGE', name: 'Sender', chatId: id, sender: 'Sender', chatTopic: 'Planning',
          body: `Message from ${id}`, bodyContentType: 'text', folderPath: 'chats/Planning', contentSize: 10,
          metadata: { chatId: id, raw: { body: { content: `Message from ${id}`, contentType: 'text' } } },
          createdAt: '2026-11-01T10:00:00Z', isDeleted: false }], totalElements: paged ? 2 : 1, totalPages: paged ? 2 : 1, size: 50, number: 1 };
      }
    } else if (path.endsWith('/exports/chat/estimate')) data = { messages: 2, attachmentBytes: 0,
      estimatedZipBytes: 20, layoutMode: body?.chatId ? 'single_thread' : 'per_message', softCapExceeded: false, hardCapExceeded: false };
    else if (path.endsWith('/exports/chat')) data = { jobId: '40000000-0000-0000-0000-000000000001',
      estimatedMessages: 2, estimatedBytes: 20, softCapWarning: false };
    else if (path.includes('/exports/chat/')) data = { status: 'RUNNING' };
    return route.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(data) });
  });
  return requests;
}

test('equal titles browse and export by the selected conversation identity', async ({ page }) => {
  const requests = await fixture(page);
  await page.goto(routePath);
  const rows = page.locator('.folder-item.has-check');
  await expect(rows).toHaveCount(2);
  await rows.nth(1).locator('.folder-name-btn').click();
  await expect(page).toHaveURL(/chatId=chat-b/);
  await expect(page.locator('.chat-item-text')).toContainText('Message from chat-b');
  await rows.nth(1).locator('input.folder-check').check();
  await expect(rows.nth(0).locator('input.folder-check')).not.toBeChecked();
  await page.locator('.recovery-toolbar-btn-download').click();
  await expect(page.getByLabel('Download all', { exact: true })).toHaveCount(0);
  await expect.poll(() => requests.filter(request => request.path.endsWith('/exports/chat/estimate')).at(-1)?.body?.chatId).toBe('chat-b');
  await page.screenshot({ path: test.info().outputPath('same-title-export.png'), fullPage: true });
  await page.locator('.btn-download').click();
  await expect.poll(() => requests.find(request => request.path.endsWith('/exports/chat'))?.body?.chatId).toBe('chat-b');
  const submitted = requests.find(request => request.path.endsWith('/exports/chat'))?.body;
  if (!submitted) throw new Error('Missing chat export request');
  expect(submitted.itemIds).toEqual([]);
  expect(submitted.threadPath).toBeUndefined();
});

test('message ticks replace whole-conversation scope and history retains identity', async ({ page }) => {
  const requests = await fixture(page);
  await page.goto(routePath);
  const rows = page.locator('.folder-item.has-check');
  await expect(rows).toHaveCount(2);
  await rows.nth(1).locator('.folder-name-btn').click();
  await expect(page.locator('.chat-item-text')).toContainText('Message from chat-b');
  await rows.nth(0).locator('.folder-name-btn').click();
  await expect(page.locator('.chat-item-text')).toContainText('Message from chat-a');
  await page.goBack();
  await expect(page.locator('.chat-item-text')).toContainText('Message from chat-b');
  await rows.nth(1).locator('input.folder-check').check();
  await page.locator('.chat-item-row input[type=checkbox]').check();
  await expect(rows.nth(1).locator('input.folder-check')).not.toBeChecked();
  await page.locator('.recovery-toolbar-btn-download').click();
  await expect.poll(() => requests.filter(request => request.path.endsWith('/exports/chat/estimate')).at(-1)?.body?.itemIds)
    .toEqual(['message-chat-b']);
  expect(requests.filter(request => request.path.endsWith('/exports/chat/estimate')).at(-1)?.body?.chatId).toBeUndefined();
});

test('an ambiguous old name link asks for a conversation and then recovers', async ({ page }) => {
  await fixture(page);
  await page.goto(routePath + '&folder=chats%2FPlanning');
  await expect(page.getByText('Several conversations have this name. Select a conversation and try again.')).toBeVisible();
  await page.locator('.folder-item.has-check').nth(1).locator('.folder-name-btn').click();
  await expect(page.locator('.chat-item-text')).toContainText('Message from chat-b');
  await expect(page.getByText('Several conversations have this name. Select a conversation and try again.')).toHaveCount(0);
});

test('a late response for another same-title chat cannot replace the selected chat', async ({ page }) => {
  let release!: () => void;
  const holdChatA = new Promise<void>(resolve => { release = resolve; });
  const requests = await fixture(page, { holdChatA });
  const late = page.waitForResponse(response => response.request().method() === 'GET'
    && new URL(response.url()).searchParams.get('chatId') === 'chat-a');
  await page.goto(routePath);
  await expect.poll(() => requests.some(request => request.method === 'GET'
    && request.path.endsWith('/chats') && request.query.get('chatId') === 'chat-a')).toBe(true);
  await page.locator('.folder-item.has-check').nth(1).locator('.folder-name-btn').click();
  await expect(page.locator('.chat-item-text')).toContainText('Message from chat-b');
  release();
  await late;
  await expect(page.locator('.chat-item-text')).toContainText('Message from chat-b');
});

test('pagination appends a distinct conversation with a repeated display name', async ({ page }) => {
  const requests = await fixture(page, { many: true });
  await page.goto(routePath);
  await expect(page.locator('.folder-item.has-check')).toHaveCount(500);
  await page.locator('.panel-left').hover();
  await page.mouse.wheel(0, 50000);
  await expect(page.locator('.folder-item.has-check')).toHaveCount(501);
  expect(requests.some(request => request.path.endsWith('/chats/groups') && request.query.get('page') === '2')).toBe(true);
  await page.locator('.folder-item.has-check').last().locator('.folder-name-btn').click();
  await expect(page.locator('.chat-item-text')).toContainText('Message from chat-500');
});

test('switching chats while loading older messages clears the old progress indicator', async ({ page }) => {
  let release!: () => void;
  const holdOlder = new Promise<void>(resolve => { release = resolve; });
  await fixture(page, { holdOlder });
  const late = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname.endsWith('/chats') && url.searchParams.get('page') === '2';
  });
  try {
    await page.goto(routePath);
    await expect(page.getByText('Loading older messages…')).toBeVisible();
    await page.locator('.folder-item.has-check').nth(1).locator('.folder-name-btn').click();
    await expect(page.locator('.chat-item-text')).toContainText('Message from chat-b');
    await expect(page.getByText('Loading older messages…')).toHaveCount(0);
    await expect(page.getByText('Start of conversation')).toBeVisible();
  } finally {
    release();
  }
  await late;
  await expect(page.locator('.chat-item-text')).toHaveCount(1);
  await expect(page.locator('.chat-item-text')).toContainText('Message from chat-b');
});

test('an unbacked tab never queries the previous tab’s snapshot', async ({ page }) => {
  const requests = await fixture(page);
  await page.goto(routePath);
  await expect(page.locator('.chat-item-text')).toContainText('Message from chat-a');
  await page.locator('.content-tab').filter({ hasText: 'Mail' }).click();
  await expect(page.getByText('No Mail backup is available for this resource.')).toBeVisible();
  await expect(page.locator('.chat-item-text')).toHaveCount(0);
  await page.locator('.content-tab').filter({ hasText: 'Chats' }).click();
  await expect(page.locator('.chat-item-text')).toContainText('Message from chat-a');
  expect(requests.filter(r => r.path.endsWith('/mail') || r.query.get('item_type') === 'EMAIL')).toHaveLength(0);
});

test('a failed conversation can be retried and is distinct from an empty backup', async ({ page }) => {
  await fixture(page);
  let attempts = 0;
  await page.route('**/snapshots/*/chats?*', route => {
    attempts++;
    return attempts === 1
      ? route.fulfill({ status: 503, json: {} })
      : route.fulfill({ json: { content: [], totalElements: 0, totalPages: 1, number: 1, size: 50 } });
  });
  await page.goto(routePath);
  await expect(page.locator('.item-list [role="alert"]')).toContainText('Failed to fetch messages');
  await expect(page.getByText('No items found')).toHaveCount(0);
  await page.getByRole('button', { name: 'Retry loading items' }).click();
  await expect(page.getByText('No messages in this conversation at this recovery point.')).toBeVisible();
  await expect(page.locator('.item-list [role="alert"]')).toHaveCount(0);
  expect(attempts).toBe(2);
});

test('an unavailable recovery point lookup can be retried without changing tabs', async ({ page }) => {
  const requests = await fixture(page);
  await page.route('**/content-snapshots', route => route.fulfill({ status: 503, json: {} }));
  await page.goto(routePath);
  await expect(page.getByText('Could not load recovery points for this resource.')).toBeVisible();
  expect(requests.filter(r => r.path.endsWith('/chats'))).toHaveLength(0);
  await page.unroute('**/content-snapshots');
  await page.getByRole('button', { name: 'Retry recovery points' }).click();
  await expect(page.locator('.chat-item-text')).toContainText('Message from chat-a');
});

test('a failed folder list can be reloaded without claiming the conversation list is empty', async ({ page }) => {
  await fixture(page);
  await page.route('**/chats/groups?*', route => route.fulfill({ status: 503, json: {} }));
  await page.goto(routePath);
  await expect(page.getByText('Could not load conversations.')).toBeVisible();
  await expect(page.getByText('No conversations at this recovery point.')).toHaveCount(0);
  await page.unroute('**/chats/groups?*');
  await page.getByRole('button', { name: 'Retry folder list' }).click();
  await expect(page.locator('.folder-item.has-check')).toHaveCount(2);
  await expect(page.getByText('Could not load conversations.')).toHaveCount(0);
});

for (const whole of [true, false]) {
  test(`prepending older messages preserves ${whole ? 'whole thread' : 'individual'} selection and exports exact IDs`, async ({ page }) => {
    let release!: () => void;
    const holdOlder = new Promise<void>(resolve => { release = resolve; });
    const requests = await fixture(page, { holdOlder });
    const rows = page.locator('.chat-item-row input[type=checkbox]');
    const header = page.locator('.item-list-header input[type=checkbox]');
    try {
      await page.goto(routePath);
      await expect(page.getByText('Loading older messages…')).toBeVisible();
      await (whole ? header : rows.first()).check();
    } finally {
      release();
    }
    await expect(rows).toHaveCount(2);
    if (whole) {
      await expect(header).toBeChecked();
      await expect(page.locator('.item-count')).toContainText('2 selected');
      await expect(rows.last()).not.toBeChecked();
    } else {
      await expect(rows.last()).toBeChecked();
      await expect(header).toHaveJSProperty('indeterminate', true);
    }
    await rows.first().check();
    const expected = whole ? ['older-message'] : ['message-chat-a', 'older-message'];
    await expect(page.locator('.chat-item-row input:checked')).toHaveCount(expected.length);
    await expect(page.locator('.folder-check:checked')).toHaveCount(0);
    await page.locator('.recovery-toolbar-btn-download').click();
    const estimate = () => requests.filter(r => r.path.endsWith('/exports/chat/estimate')).at(-1)?.body;
    await expect.poll(() => estimate()?.itemIds).toEqual(expected);
    expect(estimate()?.chatId).toBeUndefined();
  });
}

test.describe('historical recovery points', () => {
  test.use({ timezoneId: 'Asia/Kolkata' });
  test('version, message list, download date and estimate use the same historical point', async ({ page }) => {
    const requests = await fixture(page);
    const older = '30000000-0000-0000-0000-000000000002';
    const common = { resourceId: child, size: 100, status: 'COMPLETED', type: 'FULL', itemCount: 2 };
    await page.route('**/snapshots?*', route => route.fulfill({ json: {
      content: [
        { ...common, id: snapshot, createdAt: '2026-11-01T10:00:00Z' },
        { ...common, id: older, createdAt: '2026-10-01T18:45:00' },
      ], totalElements: 2, totalPages: 1, size: 200, number: 1,
    } }));
    await page.goto(routePath);
    await expect(page.locator('.chat-item-text')).toContainText('Message from chat-a');
    await page.locator('.recovery-toolbar-version-select').click();
    await page.getByRole('option', { name: /Oct 2, 2026.*12:15 AM/ }).click({ timeout: 5000 });
    await expect.poll(() => requests.some(r => r.path.endsWith('/' + older + '/chats'))).toBe(true);
    await expect(page.locator('.chat-item-text')).toContainText('Message from chat-a');
    await page.locator('.folder-check').first().check();
    await page.locator('.recovery-toolbar-btn-download').click();
    await expect.poll(() => requests.filter(r => r.path.endsWith('/exports/chat/estimate')).at(-1)?.body?.snapshotIds)
      .toEqual([older]);
    await expect(page.getByText(/Download from the backup version/)).toContainText(/Oct 2, 2026.*12:15 AM/);
  });

  test('mail restore submits the historical point shown in the confirmation', async ({ page }) => {
    const requests = await fixture(page);
    const older = '30000000-0000-0000-0000-000000000002';
    const common = { resourceId: child, size: 100, status: 'COMPLETED', type: 'FULL', itemCount: 1 };
    await page.route('**/content-snapshots', route => route.fulfill({ json: {
      resourceId: resource, snapshotCount: 2,
      byContent: { mail: { snapshotId: snapshot, childResourceId: child, itemCount: 1,
        bytesTotal: 100, createdAt: '2026-11-01T10:00:00Z' } },
    } }));
    await page.route('**/snapshots?*', route => route.fulfill({ json: {
      content: [
        { ...common, id: snapshot, createdAt: '2026-11-01T10:00:00Z' },
        { ...common, id: older, createdAt: '2026-10-01T18:45:00' },
      ], totalElements: 2, totalPages: 1, size: 200, number: 1,
    } }));
    await page.route('**/snapshots/folders?*', route => route.fulfill({ json: [{ path: '/Inbox', count: 1 }] }));
    await page.route('**/snapshots/*/mail?*', route => {
      const id = route.request().url().includes(older) ? older : snapshot;
      const subject = id === older ? 'Older mail' : 'Current mail';
      return route.fulfill({ json: { content: [{ id: 'mail-' + id, name: subject, snapshotId: id,
        itemType: 'EMAIL', folderPath: '/Inbox', metadata: { raw: { subject } } }], totalElements: 1, totalPages: 1 } });
    });
    await page.goto(routePath.replace('tab=chats', 'tab=mail'));
    await expect(page.locator('.email-item-subject')).toHaveText('Current mail');
    await page.locator('.recovery-toolbar-version-select').click();
    await page.getByRole('option', { name: /Oct 2, 2026.*12:15 AM/ }).click({ timeout: 5000 });
    await expect(page.locator('.email-item-subject')).toHaveText('Older mail');
    await page.locator('.email-item-row input[type=checkbox]').check({ timeout: 5000 });
    await page.locator('.recovery-toolbar-btn-recover').click({ timeout: 5000 });
    await expect(page.getByText(/Recover from backup version/)).toContainText(/Oct 2, 2026.*12:15 AM/);
    await page.locator('.modal-footer .btn-recover').click();
    await expect.poll(() => requests.find(r => r.path.endsWith('/jobs/restore'))?.body)
      .toMatchObject({ snapshotIds: [older], itemIds: ['mail-' + older] });
  });
});

const archiveSnapshot = '30000000-0000-0000-0000-000000000003';

async function mailboxFixture(page: Page) {
  const requests = await fixture(page);
  const point = { snapshotId: snapshot, childResourceId: child, itemCount: 3,
    bytesTotal: 100, createdAt: '2026-11-01T10:00:00Z' };
  await page.route('**/content-snapshots', route => route.fulfill({ json: {
    resourceId: resource, snapshotCount: 2,
    byContent: { mail: point, archive: { ...point, snapshotId: archiveSnapshot, childResourceId: 'archive' } },
  } }));
  const paths = ['/Inbox', '/Inbox/Projects', '/Inbox-Old'];
  await page.route('**/snapshots/folders?*', route => route.fulfill({ json: paths.map(path => ({ path, count: 1 })) }));
  await page.route('**/snapshots/*/mail?*', route => {
    const archived = route.request().url().includes(archiveSnapshot);
    const content = paths.map((folderPath, i) => {
      const subject = (archived ? 'Archived ' : 'Primary ') + i;
      return { id: subject, name: subject, snapshotId: archived ? archiveSnapshot : snapshot,
        itemType: 'EMAIL', folderPath, metadata: { raw: { subject } } };
    });
    return route.fulfill({ json: { content, totalElements: content.length, totalPages: 1 } });
  });
  await page.goto(routePath.replace('tab=chats', 'tab=mail'));
  await expect(page.locator('.email-item-subject').first()).toHaveText('Primary 0');
  const submit = async () => {
    await page.locator('.recovery-toolbar-btn-recover').click({ timeout: 5000 });
    await page.locator('.modal-footer .btn-recover').click({ timeout: 5000 });
    return () => requests.find(r => r.path.endsWith('/jobs/restore'))?.body;
  };
  return { submit, requests };
}

test('folder scope includes descendants and preserves explicit exclusions and separate IDs', async ({ page }) => {
  const { submit } = await mailboxFixture(page);
  const primary = page.locator('.folder-item.has-check:not(.archive-folder-item)');
  const parent = primary.filter({ hasText: /^Inbox1$/ }).locator('input');
  const child = primary.filter({ hasText: 'Projects' }).locator('input');
  await parent.check({ timeout: 4000 });
  await expect(child).toBeChecked();
  await expect(child).toBeDisabled();
  const rows = page.locator('.email-item-row input');
  await expect(rows.nth(1)).toBeChecked();
  await expect(rows.nth(2)).not.toBeChecked();
  await rows.nth(1).uncheck();
  await expect(parent).toHaveJSProperty('indeterminate', true);
  await rows.nth(2).check();
  await expect.poll(await submit()).toMatchObject({
    snapshotIds: [snapshot], folderPaths: ['/Inbox'], excludedItemIds: ['Primary 1'], itemIds: ['Primary 2'],
  });
});

test('folder scope switches to the archive even when folder names match primary mail', async ({ page }) => {
  const { submit } = await mailboxFixture(page);
  await page.locator('.email-item-row input').first().check();
  await page.locator('.archive-folder-item.has-check').filter({ hasText: 'Projects' }).locator('input').check();
  await expect(page.locator('.email-item-subject').first()).toHaveText('Archived 0');
  await expect(page.locator('.email-item-row input:checked')).toHaveCount(1);
  await expect.poll(await submit()).toMatchObject({
    snapshotIds: [archiveSnapshot], workloads: ['Archive'], folderPaths: ['/Inbox/Projects'], itemIds: [],
  });
});

test('folder scope returns to primary mail and clearing a parent also clears prior child ticks', async ({ page }) => {
  const { submit } = await mailboxFixture(page);
  await page.locator('.archive-folder-item.has-check').filter({ hasText: 'Projects' }).locator('input').check();
  await expect(page.locator('.email-item-subject').first()).toHaveText('Archived 0');
  const primary = page.locator('.folder-item.has-check:not(.archive-folder-item)');
  const child = primary.filter({ hasText: 'Projects' }).locator('input');
  const parent = primary.filter({ hasText: /^Inbox1$/ }).locator('input');
  await child.check();
  await expect(page.locator('.email-item-subject').first()).toHaveText('Primary 0');
  await expect(parent).toHaveJSProperty('indeterminate', true);
  await parent.check();
  await expect(child).toBeDisabled();
  await parent.uncheck();
  await expect(child).toBeEnabled();
  await expect(page.locator('.folder-check:checked')).toHaveCount(0);
  await expect(page.locator('.email-item-row input:checked')).toHaveCount(0);
  await child.check();
  await expect.poll(await submit()).toMatchObject({
    snapshotIds: [snapshot], folderPaths: ['/Inbox/Projects'], itemIds: [],
  });
});

test('scoped search clears between tabs and keeps a conversation rail term separate from its body query', async ({ page }) => {
  const requests = await fixture(page);
  await page.goto(routePath);
  const search = page.locator('.recovery-toolbar-search-input');
  const messages = () => requests.filter(r => r.path.endsWith('/chats')).at(-1)?.query;
  await expect(page.locator('.chat-item-text')).toContainText('Message from chat-a');
  await search.fill('Planning');
  await search.press('Enter');
  await expect.poll(() => messages()?.get('search')).toBe('Planning');
  await page.locator('.folder-item.has-check .folder-name-btn').nth(1).click();
  await expect(page.locator('.chat-item-text')).toContainText('Message from chat-b');
  await expect(search).toHaveValue('Planning');
  expect(messages()?.get('search')).toBeNull();
  await search.press('Enter');
  await expect.poll(() => messages()?.get('search')).toBe('Planning');
  expect(messages()?.get('chatId')).toBe('chat-b');
  await page.locator('.content-tab').filter({ hasText: 'Mail' }).click();
  await expect(search).toHaveValue('');
  await page.locator('.content-tab').filter({ hasText: 'Chats' }).click();
  await expect(search).toHaveValue('');
});

test('scoped search never carries a pending primary mailbox query into the archive', async ({ page }) => {
  await mailboxFixture(page);
  const searches: string[] = [];
  page.on('request', req => {
    const url = new URL(req.url());
    if (url.pathname.endsWith(archiveSnapshot + '/mail')) searches.push(url.searchParams.get('search') || '');
  });
  const search = page.locator('.recovery-toolbar-search-input');
  await search.fill('Primary');
  await page.getByTitle('All Exchange Online Archive items').click();
  await expect(search).toHaveValue('');
  await expect(page.locator('.email-item-subject').first()).toHaveText('Archived 0');
  await search.fill('Archived');
  await search.press('Enter');
  await expect.poll(() => searches).toEqual(['', 'Archived']);
});

test('scoped search restores only matching calendar events after reopening confirmation', async ({ page }) => {
  const requests = await fixture(page);
  await page.route('**/content-snapshots', route => route.fulfill({ json: {
    resourceId: resource, snapshotCount: 1,
    byContent: { calendar: { snapshotId: snapshot, childResourceId: child, itemCount: 2,
      bytesTotal: 100, createdAt: '2026-11-01T10:00:00Z' } },
  } }));
  await page.route('**/snapshots/*/calendar?*', route => route.fulfill({ json: {
    content: ['Planning', 'Review'].map(subject => ({
      id: subject, subject, name: subject, snapshotId: snapshot, eventType: 'Meeting',
      start: '2026-11-01T10:00:00Z', end: '2026-11-01T11:00:00Z', folderPath: 'Calendar/Work',
    })), totalElements: 2, totalPages: 1,
  } }));
  await page.goto(routePath.replace('tab=chats', 'tab=calendar'));
  await page.locator('.cal-filter-item').filter({ hasText: 'Work' }).locator('input').check({ timeout: 5000 });
  await page.locator('.recovery-toolbar-btn-recover').click();
  await page.locator('.modal-close').click();
  const search = page.locator('.recovery-toolbar-search-input');
  await search.fill('REVIEW');
  await search.press('Enter');
  await expect(page.locator('.cal-filter-sidebar').getByRole('status')).toContainText('1 matching event');
  await page.locator('.recovery-toolbar-btn-recover').click({ timeout: 5000 });
  await page.locator('.modal-footer .btn-recover').click({ timeout: 5000 });
  const restore = () => requests.find(r => r.path.endsWith('/jobs/restore'))?.body;
  await expect.poll(() => restore()?.itemIds).toEqual(['Review']);
  expect(restore()?.folderPaths).toBeUndefined();
});

test('scoped search sends SharePoint queries to the open folder and keeps loaded selection explicit', async ({ page }) => {
  const requests = await fixture(page);
  await page.route('**/with-backups*', route => route.fulfill({ json: { items: [{
    id: resource, tenant_id: tenant, kind: 'sharepoint_site', name: 'Site', provider: 'm365',
    data: {}, snapshot_count: 1, storage_bytes: 100, total_items: 2,
  }] } }));
  await page.route('**/content-snapshots', route => route.fulfill({ json: { resourceId: resource, byContent: {} } }));
  await page.route('**/snapshots?*', route => route.fulfill({ json: { content: [{
    id: snapshot, resourceId: resource, status: 'COMPLETED', createdAt: '2026-11-01T10:00:00Z',
  }] } }));
  const folder = 'Site/lists/Reports';
  await page.route('**/snapshots/folders?*', route => route.fulfill({ json: [{ path: folder, count: 2 }] }));
  const queries: URLSearchParams[] = [];
  await page.route('**/snapshots/*/files?*', route => {
    const params = new URL(route.request().url()).searchParams;
    queries.push(params);
    const content = params.get('item_type') === 'SHAREPOINT_LIST'
      ? [{ id: 'list', name: 'Reports', folderPath: 'Site/lists' }]
      : ['Q1.txt', 'Q2.txt'].filter(name => name.includes(params.get('search') || ''))
          .map(name => ({ id: name, name, folderPath: folder, blobPath: 'mock' }));
    return route.fulfill({ json: { content, totalElements: content.length, totalPages: 1 } });
  });
  await page.goto(routePath.replace('tab=chats', 'tab=site'));
  await page.locator('.od-row-folder').filter({ hasText: 'Reports' }).click({ timeout: 5000 });
  await expect(page.locator('.od-row-file')).toHaveCount(2);
  const search = page.locator('.recovery-toolbar-search-input');
  await search.fill('Q1');
  await search.press('Enter');
  await expect(page.locator('.od-row-file')).toHaveCount(1);
  expect(queries.at(-1)?.get('folder')).toBe(folder);
  expect(queries.at(-1)?.get('search')).toBe('Q1');
  await page.getByLabel('Select loaded matching files').check();
  await page.locator('.recovery-toolbar-btn-recover').click({ timeout: 5000 });
  await page.locator('.modal-footer .btn-recover').click({ timeout: 5000 });
  const restore = () => requests.find(r => r.path.endsWith('/jobs/restore'))?.body;
  await expect.poll(() => restore()?.itemIds).toEqual(['Q1.txt']);
  expect(restore()?.folderPaths).toBeUndefined();
  expect(requests.some(r => r.path.endsWith('/mail'))).toBe(false);
});

test('pagination retries the same failed page without losing checked messages', async ({ page }) => {
  await fixture(page, { holdOlder: Promise.resolve() });
  const pages: string[] = [];
  await page.route('**/snapshots/*/chats?*', route => {
    const number = new URL(route.request().url()).searchParams.get('page')!;
    if (number === '1') return route.fallback();
    pages.push(number);
    return pages.length === 1 ? route.fulfill({ status: 503, json: {} }) : route.fallback();
  });
  await page.goto(routePath);
  const rows = page.locator('.chat-item-row input[type=checkbox]');
  const retry = page.getByRole('button', { name: 'Retry loading more' });
  await expect(retry).toBeVisible({ timeout: 5000 });
  await rows.first().check();
  await retry.click();
  await expect(rows).toHaveCount(2);
  await expect(rows.last()).toBeChecked();
  await expect(retry).toHaveCount(0);
  expect(pages).toEqual(['2', '2']);
});

test('pagination coalesces a scroll burst into one mail page request', async ({ page }) => {
  await mailboxFixture(page);
  const pages: number[] = [];
  await page.route('**/snapshots/*/mail?*', route => {
    const number = Number(new URL(route.request().url()).searchParams.get('page') || 1);
    pages.push(number);
    const content = Array.from({ length: 50 }, (_, index) => {
      const subject = 'Page ' + number + ' row ' + index;
      return { id: subject, name: subject, snapshotId: snapshot, folderPath: '/Inbox',
        itemType: 'EMAIL', metadata: { raw: { subject } } };
    });
    return route.fulfill({ json: { content, totalElements: 150, totalPages: 3 } });
  });
  await page.locator('.recovery-toolbar-search-input').fill('Page');
  const rows = page.locator('.email-item-subject');
  await expect(rows).toHaveCount(50);
  for (const number of [2, 3]) {
    await page.locator('.item-list').evaluate(el => {
      el.scrollTop = el.scrollHeight;
      for (let i = 0; i < 5; i++) el.dispatchEvent(new Event('scroll'));
    });
    await expect(rows).toHaveCount(50 * number);
    await expect(rows.last()).toHaveText('Page ' + number + ' row 49');
  }
  expect(pages).toEqual([1, 2, 3]);
});

async function workspaceFixture(page: Page) {
  const requests = await fixture(page);
  const older = '30000000-0000-0000-0000-000000000002';
  await page.route('**/with-backups*', route => route.fulfill({ json: { items: [{
    id: resource, tenant_id: tenant, kind: 'power_bi', name: 'Workspace', provider: 'm365',
    data: {}, snapshot_count: 2, storage_bytes: 100, total_items: 4,
  }] } }));
  await page.route('**/content-snapshots', route => route.fulfill({ json: { resourceId: resource, byContent: {} } }));
  const common = { resourceId: resource, status: 'COMPLETED', size: 100, type: 'FULL', itemCount: 4 };
  await page.route('**/snapshots?*', route => route.fulfill({ json: { content: [
    { ...common, id: snapshot, createdAt: '2026-11-01T10:00:00Z' },
    { ...common, id: older, createdAt: '2026-10-01T10:00:00Z' },
  ] } }));
  await page.route('**/snapshots/*/items?*', route => {
    const prefix = route.request().url().includes(older) ? 'Earlier' : 'Latest';
    const content = ['REPORT', 'SEMANTIC_MODEL', 'WORKSPACE', 'MISSING'].map((type, index) => ({
      id: prefix + index, itemType: 'POWER_BI_' + type, name: prefix + ' ' + type,
      blobPath: index === 3 ? null : 'mock', metadata: { restore_supported: index < 2 },
    }));
    return route.fulfill({ json: { content, totalPages: 1, totalElements: 4 } });
  });
  await page.goto(routePath.replace('tab=chats', 'tab=files'));
  await expect(page.locator('.pbi-row')).toHaveCount(4);
  return { requests, older };
}

test('Power BI download-only rows stay exportable without enabling recovery', async ({ page }) => {
  const { requests } = await workspaceFixture(page);
  await expect(page.getByLabel('Select Latest MISSING')).toBeDisabled();
  await page.getByLabel('Select all workspace files').check();
  await expect(page.locator('.pbi-row input:checked')).toHaveCount(3);
  await expect(page.locator('.recovery-toolbar-btn-recover')).toBeDisabled();
  await expect(page.locator('.recovery-toolbar-note')).toContainText('download-only');
  await page.locator('.recovery-toolbar-btn-download').click({ timeout: 5000 });
  await expect(page.locator('.modal-content')).toContainText('3 selected Power BI files as ZIP');
  await expect(page.locator('.modal-content')).not.toContainText('PST');
  await page.locator('.btn-download').click({ timeout: 5000 });
  const job = () => requests.find(r => r.path.endsWith('/jobs/export'))?.body;
  await expect.poll(job).toMatchObject({ restoreType: 'EXPORT_ZIP', snapshotIds: [snapshot],
    itemIds: ['Latest0', 'Latest1', 'Latest2'] });
  const submitted = job();
  if (!submitted) throw new Error('Missing export request');
  expect(submitted.exportFormat).toBeUndefined();
  expect(requests.some(r => r.path.endsWith('/jobs/restore'))).toBe(false);
});

test('Power BI mixed supported types restore only the selected historical point', async ({ page }) => {
  const { requests, older } = await workspaceFixture(page);
  await page.getByLabel('Select Latest WORKSPACE').check();
  await page.locator('.recovery-toolbar-version-select').click();
  await page.getByRole('option', { name: /Oct/ }).click({ timeout: 5000 });
  await expect(page.getByLabel('Select Earlier REPORT')).toBeVisible();
  await expect(page.locator('.pbi-row input:checked')).toHaveCount(0);
  await page.getByLabel('Select Earlier REPORT').check();
  await page.getByLabel('Select Earlier SEMANTIC_MODEL').check();
  await page.locator('.recovery-toolbar-btn-recover').click({ timeout: 5000 });
  await expect(page.locator('.modal-content')).toContainText('Power BI restores');
  await page.locator('.modal-footer .btn-recover').click({ timeout: 5000 });
  await expect.poll(() => requests.find(r => r.path.endsWith('/jobs/restore'))?.body)
    .toMatchObject({ snapshotIds: [older], itemIds: ['Earlier0', 'Earlier1'] });
});
