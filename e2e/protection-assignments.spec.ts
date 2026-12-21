import { test, expect, type Page } from '@playwright/test';

test.use({ baseURL: process.env.E2E_URL || 'http://127.0.0.1:5189', actionTimeout: 5000 });
const tenant = '10000000-0000-0000-0000-000000000001';
const policy = { id: '20000000-0000-0000-0000-000000000001', name: 'Daily' };

async function fixture(page: Page) {
  await page.addInitScript(() => localStorage.setItem('user', JSON.stringify({ id: 'qa', roles: ['SUPER_ADMIN'] })));
  const state = { assigned: false, fail: false, count: 2 };
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    let json: unknown = {};
    if (path.endsWith('/auth/me')) json = { id: 'qa', roles: ['SUPER_ADMIN'] };
    if (path.endsWith('/tenants')) json = [{ id: tenant, type: 'M365', displayName: 'Demo' }];
    if (path.includes('/tenants/')) json = { id: tenant, type: 'M365', displayName: 'Demo' };
    if (path.endsWith('/policies')) json = [policy];
    if (path.endsWith('/resources/by-type') && new URL(route.request().url()).searchParams.get('type') !== 'ENTRA_USER') {
      return route.fulfill({ json: { items: [], item_number: 0 } });
    }
    if (path.endsWith('/resources/by-type')) json = {
      item_number: state.count, items: ['One', 'Two'].map(id => ({
        id, name: id, kind: 'entra_user', data: {}, usage: {}, provider: 'm365',
        protections: state.assigned ? [{ policy_id: policy.id }] : null,
      })),
    };
    if (path.endsWith('/assign-policy')) {
      if (state.fail) return route.fulfill({ status: 400, json: { detail: 'Policy is no longer available' } });
      state.assigned = true;
      return route.fulfill({ status: 204 });
    }
    if (path.endsWith('/bulk-assign-policy')) {
      const body = route.request().postDataJSON();
      if (body.dryRun) return route.fulfill({ json: {
        dryRun: true, assigned: 0, matched: state.count, targetCount: state.count + 1, scopeToken: 'preview',
      } });
      if (body.filter && body.expectedScope !== 'preview') return route.fulfill({ status: 409, json: {} });
      if (state.fail) return route.fulfill({ status: 409, json: { detail: 'Matching resources changed' } });
      state.assigned = false;
      json = { assigned: 0, unassigned: state.count + 1, not_found: [] };
    }
    return route.fulfill({ json });
  });
  return state;
}

async function users(page: Page) {
  await page.goto(`/tenants/${tenant}/m365/protection`);
  await page.locator('.resource-tab', { hasText: /^Users$/ }).click();
  await expect(page.locator('.sla-header')).toHaveCount(2);
}

test('a failed row change stays visible and success refreshes linked rows', async ({ page }) => {
  const state = await fixture(page);
  await users(page);
  for (const fail of [true, false]) {
    state.fail = fail;
    await page.locator('.sla-header').first().click();
    await page.locator('.sla-item', { hasText: 'Daily' }).click();
    if (fail) {
      await expect(page.locator('.bulk-notice')).toContainText('Policy is no longer available');
      await expect(page.locator('.sla-header')).toHaveText(['Not protected', 'Not protected']);
    }
  }
  await expect(page.locator('.sla-header')).toHaveText(['Daily', 'Daily']);
  await page.getByLabel('Select all 2 resources on this page').check();
  await page.locator('.sla-assign-wrapper .action-btn').click();
  await page.locator('.sla-dropdown-item').first().click();
  await expect(page.locator('.bulk-notice')).toContainText('Removed protection from 3');
  await expect(page.locator('.sla-header')).toHaveText(['Not protected', 'Not protected']);
});

test('all-matching removal confirms linked targets and rejects a changed selection', async ({ page }) => {
  const state = await fixture(page);
  Object.assign(state, { assigned: true, count: 55 });
  await users(page);
  for (const fail of [true, false]) {
    state.fail = fail;
    if (fail) {
      await page.getByLabel('Select all 2 resources on this page').check();
      await page.getByText('Select all 55 matching').click();
    }
    await page.locator('.sla-assign-wrapper .action-btn').click();
    await page.locator('.sla-dropdown-item').first().click();
    await expect(page.locator('.bulk-confirm-sub')).toContainText('1 additional linked');
    await page.getByRole('button', { name: 'Remove from 56 resources' }).click();
    if (fail) {
      await expect(page.locator('.bulk-notice')).toContainText('Matching resources changed');
      await expect(page.locator('.sla-header')).toHaveText(['Daily', 'Daily']);
    }
  }
  await expect(page.locator('.bulk-notice')).toContainText('Removed protection from 56');
  await expect(page.locator('.sla-header')).toHaveText(['Not protected', 'Not protected']);
});

test('policy choices include later pages and a delayed preview cannot follow a tab change', async ({ page }) => {
  const state = await fixture(page);
  state.count = 55;
  await page.route('**/policies?*', route => {
    const offset = Number(new URL(route.request().url()).searchParams.get('offset'));
    const items = offset === 0 ? [policy] : [{ id: 'second', name: 'Monthly' }];
    return route.fulfill({ json: { items, total: 2, limit: 1, offset } });
  });
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/bulk-assign-policy', async route => {
    await wait;
    await route.fallback();
  });
  await users(page);
  await page.getByLabel('Select all 2 resources on this page').check();
  await page.getByText('Select all 55 matching').click();
  await page.locator('.sla-assign-wrapper .action-btn').click();
  const preview = page.waitForRequest('**/bulk-assign-policy', { timeout: 5000 });
  await page.locator('.sla-dropdown-item', { hasText: 'Monthly' }).click();
  expect((await preview).postDataJSON()).toMatchObject({ dryRun: true, policyId: 'second', guardScope: true });
  await page.locator('.resource-tab', { hasText: /^Rooms$/ }).click();
  const finished = page.waitForResponse('**/bulk-assign-policy', { timeout: 5000 });
  release();
  await (await finished).finished();
  await expect(page.locator('.sla-assign-wrapper .action-btn')).toBeDisabled();
  await expect(page.getByText('No resources found.')).toBeVisible();
  await expect(page.locator('.bulk-confirm-modal')).toHaveCount(0);
});

test('Protection gates new backup jobs independently of retained recovery history', async ({ page }) => {
  await fixture(page);
  const states = ['inaccessible', 'suspended', 'pending_deletion', 'RETRYING', 'PENDING', 'CANCELLING', 'unassigned', 'ready'];
  await page.route('**/resources/by-type?*', route => {
    const isUser = new URL(route.request().url()).searchParams.get('type') === 'ENTRA_USER';
    const items = isUser ? states.map(name => ({
      id: name, name, kind: 'entra_user', data: {}, usage: { size: 25 }, status: name,
      last_backup: name === 'ready' ? null : '2026-04-01T00:00:00Z', last_backup_status: name.toUpperCase(),
      protections: name === 'unassigned' ? null : [{ policy_id: policy.id }],
    })) : [];
    return route.fulfill({ json: { items, item_number: items.length } });
  });
  await page.goto(`/tenants/${tenant}/m365/protection`);
  await page.locator('.resource-tab', { hasText: /^Users$/ }).click();
  const rows = page.locator('.resources-table tbody tr');
  await expect(rows).toHaveCount(states.length);
  for (const [index, name] of states.entries()) {
    const actions = rows.nth(index).locator('.actions-cell button');
    if (name === 'ready') {
      await expect(actions.first()).toBeEnabled();
      await expect(actions.last()).toBeDisabled();
    } else {
      await expect(actions.first()).toBeDisabled();
      await expect(actions.first()).toHaveAttribute('title', /.+/);
      await expect(actions.last()).toBeEnabled();
    }
  }
});
