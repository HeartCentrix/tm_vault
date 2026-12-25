import { test, expect, type Page } from '@playwright/test';

const origin = process.env.E2E_URL || 'http://127.0.0.1:5191';
test.use({ channel: 'chrome', baseURL: origin, viewport: { width: 1480, height: 850 } });

const tenant = '10000000-0000-0000-0000-000000000001';
const resource = '20000000-0000-0000-0000-000000000008';
const snapshot = '30000000-0000-0000-0000-000000000008';
const row = (id: string, itemType: string, externalId: string, name: string, metadata = {}) => ({ id, itemType, externalId, name, metadata });
const planner = [
  row('p1', 'PLANNER_PLAN', 'P1', 'Office move', { raw: { title: 'Office move' } }),
  row('p2', 'PLANNER_PLAN', 'P2', 'Budget', { raw: { title: 'Budget' } }),
  row('b1', 'PLANNER_BUCKET', 'B1', 'To do', { planId: 'P1', raw: {} }),
  row('b2', 'PLANNER_BUCKET', 'B2', 'Done', { planId: 'P1', raw: {} }),
  row('t1', 'PLANNER_TASK', 'T1', 'Order boxes', { planId: 'P1', raw: { bucketId: 'B1', percentComplete: 0, dueDateTime: '2027-01-10T10:00:00Z' } }),
  row('t2', 'PLANNER_TASK', 'T2', 'Book van', { planId: 'P1', raw: { bucketId: 'B1', percentComplete: 0 } }),
  row('t3', 'PLANNER_TASK', 'T3', 'Sign lease', { planId: 'P1', raw: { bucketId: 'B2', percentComplete: 100 } }),
  row('t4', 'PLANNER_TASK', 'T4', 'Forecast', { planId: 'P2', raw: {} }),
  ...['T1', 'T2', 'T3', 'T4'].map(t => row(`d${t}`, 'PLANNER_TASK_DETAILS', `${t}:details`, `${t} (details)`, { taskId: t, planId: t === 'T4' ? 'P2' : 'P1' })),
];
const todo = [
  row('l1', 'TODO_LIST', 'L1', 'Groceries', { raw: {} }),
  row('x1', 'TODO_TASK', 'X1', 'Milk', { listId: 'L1', raw: { status: 'notStarted', body: { content: 'two bottles', contentType: 'text' } } }),
  row('c1', 'TODO_TASK_CHECKLIST', 'X1:checklist', 'Milk (checklist)', { listId: 'L1', taskId: 'X1' }),
];
const content: Record<string, unknown> = {
  dT1: { description: 'Twenty large ones', checklist: { a: { title: 'Ask for tape', isChecked: true } } },
  c1: { value: [{ displayName: 'Lactose free', isChecked: false }] },
};

async function serve(page: Page, kind: string, rows: ReturnType<typeof row>[]) {
  const posts: Array<{ path: string; body: { itemIds: string[]; selectionScope?: string; workloads?: string[]; exportFormat?: string } }> = [];
  await page.addInitScript(() => localStorage.setItem('user', JSON.stringify({ id: 'synthetic-qa', email: 'qa@example.invalid', roles: ['SUPER_ADMIN'] })));
  await page.route('**/api/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const headers = { 'Access-Control-Allow-Origin': new URL(origin).origin, 'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'content-type,idempotency-key' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    let data: unknown = {};
    if (request.method() === 'POST') { posts.push({ path, body: request.postDataJSON() }); data = { jobId: '40000000-0000-0000-0000-000000000001', status: 'QUEUED' }; }
    else if (path.endsWith('/tenants')) data = [{ id: tenant, displayName: 'Synthetic tenant', type: 'M365', status: 'ACTIVE' }];
    else if (path.includes('/tenants/')) data = { id: tenant, displayName: 'Synthetic tenant', type: 'M365', status: 'ACTIVE' };
    else if (path.endsWith('/auth/me')) data = { id: 'synthetic-qa', email: 'qa@example.invalid', roles: ['SUPER_ADMIN'] };
    else if (path.endsWith('/with-backups')) data = { items: [{ id: resource, tenant_id: tenant, kind, provider: 'm365', external_id: 'g',
      name: kind === 'todo' ? 'Synthetic person To Do' : 'Synthetic group Planner', data: {}, storage_bytes: 100 }] };
    else if (path.endsWith('/storage-summary')) data = { resourceId: resource, subtreeSize: 100, totalBytes: 100, deltas: { week: 0, month: 0, year: 0 }, dailySeries: [] };
    else if (path.endsWith('/content-snapshots')) data = { resourceId: resource, snapshotCount: 1, byContent: {} };
    else if (path.endsWith('/content')) data = { source: 'blob', content: content[path.split('/').at(-2)!] ?? {} };
    else if (path.endsWith(`/${snapshot}/items`)) data = { content: rows, totalElements: rows.length, totalPages: 1, size: 1000, number: 1 };
    else if (path.endsWith('/snapshots')) data = { content: [{ id: snapshot, resourceId: resource, createdAt: '2026-12-25T10:00:00Z',
      size: 100, status: 'COMPLETED', type: 'FULL', itemCount: rows.length }], totalElements: 1, totalPages: 1, size: 20, number: 1 };
    else if (path.includes('/snapshots/')) data = { content: [], totalElements: 0, totalPages: 1, size: 50, number: 1 }; // e.g. /files of a run that found nothing new
    else if (path.includes('/activity')) data = { items: [], total: 0 };
    return route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify(data) });
  });
  await page.goto(`/tenants/${tenant}/m365/protection/recovery?resourceId=${resource}`);
  return posts;
}
const action = async (page: Page, name: 'Recover' | 'Download') => {
  await page.getByRole('button', { name: new RegExp(`^${name} \\(`) }).click();
  return page.locator('.modal-content');
};

test('Planner: plans, buckets, tasks and their description', async ({ page }) => {
  await serve(page, 'planner', planner);
  await page.getByRole('button', { name: 'Office move' }).click();
  await expect(page.locator('.panel-middle strong')).toHaveText(['Done', 'To do']);
  await expect(page.locator('.panel-middle .item-subject')).toHaveText(['Sign lease', 'Book van', 'Order boxes']);
  await page.getByText('Order boxes').click();
  await expect(page.locator('.panel-right')).toContainText('Twenty large ones');
  await expect(page.locator('.panel-right')).toContainText('Ask for tape');
  await expect(page.locator('.panel-right')).toContainText('Office move');
  await expect(page.getByText('OneDrive', { exact: true })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('planner.png') });
});

test('one ticked task is restored with its details, bucket and plan, and the dialog says where to', async ({ page }) => {
  const posts = await serve(page, 'planner', planner);
  await page.getByRole('button', { name: 'Office move' }).click();
  await page.getByRole('checkbox', { name: 'Select Order boxes' }).check();
  const dialog = await action(page, 'Recover');
  await expect(dialog).toContainText('new plan');
  await expect(dialog).toContainText('same group');
  await expect(dialog).not.toContainText('Overwrite');
  await page.screenshot({ path: test.info().outputPath('planner-recover.png') });
  await dialog.getByRole('button', { name: 'Recover' }).click();
  await expect.poll(() => posts.length).toBe(1);
  expect([...posts[0].body.itemIds].sort()).toEqual(['b1', 'dT1', 'p1', 't1']);
});

test('ticking a bucket, a plan, everything; unticking one task takes only that one away', async ({ page }) => {
  const posts = await serve(page, 'planner', planner);
  await page.getByRole('button', { name: 'Office move' }).click();
  await page.getByRole('checkbox', { name: 'Select the plan Office move' }).check();
  await expect(page.getByRole('button', { name: 'Recover (3)' })).toBeVisible();
  await page.getByRole('checkbox', { name: 'Select Book van' }).uncheck();
  await expect(page.getByRole('checkbox', { name: 'Select the plan Office move' })).not.toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Select the bucket Done' })).toBeChecked();
  const dialog = await action(page, 'Download');
  await expect(dialog).toContainText('ZIP');
  await expect(dialog).not.toContainText('PST');
  await dialog.getByRole('button', { name: 'Download' }).click();
  await expect.poll(() => posts.length).toBe(1);
  expect([...posts[0].body.itemIds].sort()).toEqual(['b1', 'b2', 'dT1', 'dT3', 'p1', 't1', 't3']);
  expect(posts[0].body.exportFormat).toBeUndefined();
  await page.getByRole('checkbox', { name: 'Select every plan' }).check();
  await expect(page.getByRole('button', { name: 'Recover (4)' })).toBeVisible();
});

test('To Do: lists, tasks and their checklist; all lists are not narrowed to mail', async ({ page }) => {
  const posts = await serve(page, 'todo', todo);
  await page.getByText('Milk', { exact: true }).click();
  await expect(page.locator('.panel-right')).toContainText('two bottles');
  await expect(page.locator('.panel-right')).toContainText('Lactose free');
  await page.screenshot({ path: test.info().outputPath('todo.png') });
  await page.getByRole('checkbox', { name: 'Select Milk' }).check();
  const dialog = await action(page, 'Recover');
  await expect(dialog).toContainText('new list');
  await dialog.getByText('Recover all lists').click();
  await dialog.getByRole('button', { name: 'Recover' }).click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0].body.selectionScope).toBe('ALL');
  expect(posts[0].body.workloads).toBeUndefined();
});
