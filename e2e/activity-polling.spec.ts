import { test, expect, type Page, type Route } from '@playwright/test';

test.use({ channel: 'chrome', baseURL: process.env.E2E_URL || 'http://127.0.0.1:5189' });
const tenant = '10000000-0000-0000-0000-000000000001';
const activity = (name = 'Mailbox') => ({ items: [{ id: 'job-live', operation: 'BACKUP',
  object: name, status: 'In Progress', start_time: new Date().toISOString(), progressPct: 10 }],
  total: 1, page: 1, size: 50, has_more: false });

async function fixture(page: Page) {
  await page.clock.install();
  await page.addInitScript(() => {
    localStorage.setItem('user', JSON.stringify({ id: 'qa', roles: ['SUPER_ADMIN'] }));
    const observed: { done: boolean; aborted: boolean; hasSignal: boolean }[] = [];
    Object.assign(window, { activityRequests: observed });
    const original = window.fetch;
    window.fetch = (input, init) => {
      if (!String(input).includes('/activity?')) return original(input, init);
      const call = { done: false, aborted: false, hasSignal: Boolean(init?.signal) };
      observed.push(call);
      init?.signal?.addEventListener('abort', () => { call.aborted = true; });
      return original(input, init).finally(() => { call.done = true; });
    };
  });
  const state = { calls: 0, hold: false, held: [] as Route[], payload: undefined as unknown };
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    const headers = { 'Access-Control-Allow-Origin': new URL(process.env.E2E_URL || 'http://127.0.0.1:5189').origin,
      'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': 'content-type' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    let data: unknown = {};
    if (path.endsWith('/activity')) {
      state.calls++;
      if (state.hold) { state.held.push(route); return; }
      data = state.payload || activity();
    } else if (path.endsWith('/auth/me')) data = { id: 'qa', roles: ['SUPER_ADMIN'] };
    else if (path.endsWith('/tenants')) data = [{ id: tenant, displayName: 'Synthetic tenant', type: 'M365', status: 'ACTIVE' }];
    else if (path.includes('/tenants/')) data = { id: tenant, displayName: 'Synthetic tenant', type: 'M365', status: 'ACTIVE' };
    else if (path.endsWith('/backup/size')) data = { total: '1 KB', totalBytes: 1000, freshness: 'fresh', eligibleCount: 1, freshCount: 1, missingCount: 0, staleCount: 0, dailyData: [] };
    else if (path.endsWith('/status/24hour')) data = { success: 1, warnings: 0, failures: 0, inProgress: 1, stalled: 0 };
    else if (path.endsWith('/status/7day')) data = { dailyStatus: [], summary: { totalBackups: 1, successRate: 100, avgDuration: '1m' } };
    return route.fulfill({ headers, contentType: 'application/json', body: JSON.stringify(data) });
  });
  return state;
}

test('slow Activity poll completes without overlapping or losing its response', async ({ page }) => {
  const state = await fixture(page);
  await page.goto('/activity');
  await expect(page.getByText('Mailbox', { exact: true })).toBeVisible();
  const before = state.calls;
  state.hold = true;
  await page.clock.fastForward(9000);
  await expect.poll(() => state.calls).toBe(before + 1);
  await page.clock.fastForward(25000);
  expect(await page.evaluate(() => (window as unknown as { activityRequests: { done: boolean; aborted: boolean }[] })
    .activityRequests.filter(request => !request.done && !request.aborted).length)).toBe(1);
  state.hold = false;
  await state.held[0].fulfill({ contentType: 'application/json', body: JSON.stringify(activity('Refreshed mailbox')) });
  await expect(page.getByText('Refreshed mailbox', { exact: true })).toBeVisible();
});

test('failed Activity poll releases ownership for the next refresh', async ({ page }) => {
  const state = await fixture(page);
  await page.goto('/activity');
  await expect(page.getByText('Mailbox', { exact: true })).toBeVisible();
  state.hold = true;
  const before = state.calls;
  await page.clock.fastForward(9000);
  await expect.poll(() => state.calls).toBe(before + 1);
  await state.held[0].fulfill({ status: 503, body: 'unavailable' });
  const warning = page.getByText('Refresh failed. Showing previous results while retrying.');
  await expect(warning).toBeVisible();
  await expect(page.getByText('Mailbox', { exact: true })).toBeVisible();
  state.hold = false;
  await page.clock.fastForward(9000);
  await expect.poll(() => state.calls).toBe(before + 2);
  await expect(warning).toHaveCount(0);
});

test('Overview visibility refresh and timer share Activity request ownership', async ({ page }) => {
  const state = await fixture(page);
  await page.goto(`/tenants/${tenant}/m365/overview`);
  await expect(page.getByText('Mailbox', { exact: true })).toBeVisible();
  const before = state.calls;
  state.hold = true;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(() => state.calls).toBe(before + 1);
  await page.clock.fastForward(31000);
  expect(await page.evaluate(() => (window as unknown as { activityRequests: { done: boolean; aborted: boolean }[] })
    .activityRequests.filter(request => !request.done && !request.aborted).length)).toBe(1);
  state.hold = false;
  await state.held[0].fulfill({ contentType: 'application/json', body: JSON.stringify(activity('Refreshed mailbox')) });
  await expect(page.getByText('Refreshed mailbox', { exact: true })).toBeVisible();
});

test('changing Activity filters aborts the obsolete poll and applies the new response', async ({ page }) => {
  const state = await fixture(page);
  await page.goto('/activity');
  await expect(page.getByText('Mailbox', { exact: true })).toBeVisible();
  state.hold = true;
  await page.clock.fastForward(9000);
  await expect.poll(() => state.held.length).toBe(1);
  state.hold = false;
  await page.locator('select').filter({ has: page.locator('option[value="BACKUP"]') }).selectOption('BACKUP');
  await expect.poll(async () => page.evaluate(() => (window as unknown as {
    activityRequests: { aborted: boolean; hasSignal: boolean }[]
  }).activityRequests.some(request => request.hasSignal && request.aborted))).toBe(true);
  await expect(page.getByText('Mailbox', { exact: true })).toBeVisible();
  await state.held[0].fulfill({ contentType: 'application/json', body: JSON.stringify(activity('Obsolete mailbox')) }).catch(() => {});
  await expect(page.getByText('Obsolete mailbox', { exact: true })).toHaveCount(0);
});


test('provider waiting remains active until its durable receipt settles', async ({ page }) => {
  const state = await fixture(page);
  const pending = { ...activity(), items: [{ ...activity().items[0], status: 'Done', progressPct: 100,
    provider_work: { state: 'WAITING', pending_leaves: 1 } }] };
  state.payload = pending;
  await page.goto('/activity');
  await expect(page.getByText('Waiting for Microsoft; backup will resume automatically')).toBeVisible();
  const row = page.getByRole('row').filter({ hasText: 'Mailbox' });
  await expect(row).not.toContainText('100%');
  state.payload = { ...pending, items: [{ ...pending.items[0], provider_work: { state: 'COMPLETE', pending_leaves: 0 } }] };
  await page.clock.fastForward(9000);
  await expect(page.getByText('Waiting for Microsoft; backup will resume automatically')).toHaveCount(0);
  await expect(row).toContainText('Done');
  await expect(row).not.toContainText('In Progress');
});

test('Activity date changes restart pagination and preserve status', async ({ page }) => {
  const state = await fixture(page);
  state.payload = { ...activity(), total: 101, has_more: true };
  await page.goto('/activity');
  await expect(page.getByText('Mailbox', { exact: true })).toBeVisible();
  const query = (field: string, value: string) => page.waitForRequest(request => {
    const url = new URL(request.url());
    return url.pathname.endsWith('/activity') && url.searchParams.get(field) === value;
  }, { timeout: 5000 });
  const status = query('status', 'In Progress');
  await page.locator('.inline-filters select').last().selectOption('In Progress');
  await status;
  for (const [label, field] of [['Start date', 'start_date'], ['End date', 'end_date']]) {
    const second = query('page', '2');
    await page.getByRole('button', { name: /Next/ }).first().click();
    await second;
    const filtered = query(field, '2026-02-28');
    await page.getByLabel(label).fill('2026-02-28');
    const params = new URL((await filtered).url()).searchParams;
    expect(params.get('page')).toBe('1');
    expect(params.get('status')).toBe('In Progress');
  }
});

test('Risk filters never offer an unrelated Audit CSV', async ({ page }) => {
  await fixture(page);
  await page.goto('/activity');
  await page.getByRole('button', { name: 'Risk', exact: true }).click();
  await expect(page.getByText('All Risk Levels', { exact: true })).toBeAttached();
  await expect(page.locator('.download-btn')).toHaveCount(0);
  await page.getByRole('button', { name: 'Audit', exact: true }).click();
  await expect(page.locator('.download-btn')).toBeVisible();
});

test('Activity refresh retries a failed filter without showing stale results', async ({ page }) => {
  const state = await fixture(page);
  await page.goto('/activity');
  await expect(page.getByText('Mailbox', { exact: true })).toBeVisible();
  await page.route('**/activity?*', route => route.fulfill({ status: 503, json: {} }), { times: 1 });
  await page.getByLabel('Start date').fill('2026-02-01');
  await expect(page.getByText('Could not load activity. Use Refresh to retry.')).toBeVisible();
  await expect(page.getByText('Mailbox', { exact: true })).toHaveCount(0);
  state.payload = activity('Updated mailbox');
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByText('Updated mailbox', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Start date')).toHaveValue('2026-02-01');
});

test('Activity refresh discards a late Risk result after a filter change', async ({ page }) => {
  await fixture(page);
  let held: Route | undefined;
  const response = (name: string) => ({ total: 1, items: [{ id: name, resource_name: name,
    occurred_at: '2026-01-01T12:00:00Z', action: 'TEST', risk_level: 'HIGH', risk_score: 75 }] });
  await page.route('**/risk-signals?*', route => {
    if (!new URL(route.request().url()).searchParams.has('risk_level')) { held = route; return; }
    return route.fulfill({ json: response('New signal') });
  });
  await page.goto('/activity');
  await page.getByRole('button', { name: 'Risk', exact: true }).click();
  await expect.poll(() => !!held).toBe(true);
  const done = page.waitForEvent('requestfailed', { predicate: r => r === held?.request(), timeout: 5000 });
  await page.locator('.inline-filters select').selectOption('HIGH');
  await done;
  await held!.fulfill({ json: response('Old signal') });
  await expect(page.getByText('New signal', { exact: true })).toBeVisible();
  await expect(page.getByText('Old signal', { exact: true })).toHaveCount(0);
});

test('Overview separates stalled backups, scopes protection totals and sends the browser timezone', async ({ page }) => {
  await fixture(page);
  const zones = new Map<string, string | null>();
  await page.route('**/dashboard/**', route => {
    const url = new URL(route.request().url());
    zones.set(url.pathname.split('/').at(-1)!, url.searchParams.get('tz'));
    if (url.pathname.endsWith('/24hour')) return route.fulfill({ json: {
      success: 1, warnings: 0, failures: 0, inProgress: 5, stalled: 2, stallThresholdSeconds: 86400,
    } });
    if (url.pathname.endsWith('/protection/status')) return route.fulfill({ json: {
      users: { protectedCount: 999, total: 1000 }, virtualMachines: { protectedCount: 1, total: 200 },
    } });
    return route.fallback();
  });
  await page.goto(`/tenants/${tenant}/m365/overview`);
  await expect(page.locator('.status-summary-title')).toHaveText('Stalled');
  await expect(page.locator('.status-summary-row.running strong')).toHaveText('3');
  await expect(page.locator('.status-summary-row.stalled strong')).toHaveText('2');
  await expect(page.locator('.status-summary-row.stalled')).toHaveAttribute('title', /1,?440 minutes/);
  await expect(page.locator('.protection-summary-value')).toHaveText('>99%');
  await expect(page.locator('.protection-summary-value')).toHaveAttribute('title', /999 of 1,?000/);
  const browserZone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  expect(zones.get('7day')).toBe(browserZone);
  expect(zones.get('size')).toBe(browserZone);
});

test('Overview never reports an empty backup window as success or counts restores as backups', async ({ page }) => {
  const state = await fixture(page);
  state.payload = { ...activity(), items: [{ ...activity().items[0], operation: 'RESTORE' }] };
  await page.route('**/status/24hour?*', route => route.fulfill({ json: { success: 0, warnings: 0, failures: 0 } }));
  await page.goto(`/tenants/${tenant}/m365/overview`);
  await expect(page.getByText('Mailbox', { exact: true })).toBeVisible();
  await expect(page.locator('.status-summary-title')).toHaveText('No backups');
  await expect(page.locator('.status-summary-row.running')).toHaveCount(0);
  await expect(page.locator('.status-summary-btn')).toBeEnabled();
});

test('Overview keeps a fresh backup visible while the aggregate still says zero', async ({ page }) => {
  await fixture(page);
  await page.goto(`/tenants/${tenant}/m365/overview`);
  await expect(page.getByText('Mailbox', { exact: true })).toBeVisible();
  await expect(page.locator('.status-summary-title')).toHaveText('In progress');
  await expect(page.locator('.status-summary-btn')).toBeDisabled();
});
