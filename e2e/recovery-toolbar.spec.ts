import { test, expect, type Page } from '@playwright/test';
import { fixture, resource, routePath, snapshot } from './chatFixture';

const page1 = (content: object[]) => ({ content, total: content.length, totalElements: content.length, totalPages: 1, size: 500, number: 1, page: 1, hasMore: false });
const only = (kind: string, name: string) => async (page: Page) => {
  await page.route('**/with-backups**', route => route.fulfill({ json: { items: [{ id: resource, kind, provider: 'm365', external_id: 'x', name, data: {}, storage_bytes: 100 }] } }));
  await page.route(/\/snapshots(\?|$)/, route => route.fulfill({ json: page1([{ id: snapshot, resourceId: resource, createdAt: '2026-11-01T10:00:00Z', size: 100, status: 'COMPLETED', type: 'FULL', itemCount: 2 }]) }));
  await page.route('**/snapshots/*/files**', route => route.fulfill({ json: page1([]) }));
};
const views: Record<string, { tab: string; tick?: string; setup?: (page: Page) => Promise<void> }> = {
  'user, mail': { tab: 'mail' },
  'user, chats with their note': { tab: 'chats', tick: '.chat-item-row input[type=checkbox]' },
  site: { tab: '', tick: '.od-row-folder input[type=checkbox]', setup: async page => {
    await only('sharepoint_site', 'Synthetic site')(page);
    await page.route('**/snapshots/folders**', route => route.fulfill({ json: page1([{ path: 'Synthetic site/lists/Documents', count: 12345 }]) }));
  } },
  planner: { tab: '', tick: '.panel-left input[type=checkbox]', setup: async page => {
    await only('planner', 'Synthetic group Planner')(page);
    await page.route('**/snapshots/*/items**', route => route.fulfill({ json: page1([
      { id: 'p', itemType: 'PLANNER_PLAN', externalId: 'P', name: 'Office move', metadata: {} },
      { id: 't', itemType: 'PLANNER_TASK', externalId: 'T', name: 'Order boxes', metadata: { planId: 'P', raw: {} } }]) }));
  } },
};

for (const [name, view] of Object.entries(views)) for (const theme of ['light', 'dark']) {
  test(`toolbar parts stay inside at laptop widths: ${name}, ${theme}`, async ({ page }) => {
    await fixture(page);
    await view.setup?.(page);
    await page.addInitScript(value => localStorage.setItem('tm-theme', value), theme);
    await page.goto(routePath.replace('&tab=chats', view.tab && `&tab=${view.tab}`));
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    if (view.tick) {
      await page.locator(view.tick).first().click();
      await expect(page.getByRole('button', { name: /^Download \(/ })).toBeVisible();
    }
    for (const width of [1280, 1360, 1440, 1920]) {
      await page.setViewportSize({ width, height: 800 });
      const wrong = await page.locator('.recovery-toolbar').evaluate(bar => {
        const box = bar.getBoundingClientRect();
        const panel = bar.closest('.recovery-content-panel')!.getBoundingClientRect();
        const found: string[] = [];
        if (box.right > panel.right + 0.5) found.push('toolbar wider than its panel');
        const parts = ['.recovery-toolbar-search-field', '.recovery-toolbar-version', '.recovery-toolbar-note', '.recovery-toolbar-btn-download', '.recovery-toolbar-btn-recover']
          .flatMap(s => [...bar.querySelectorAll(s)].map(e => ({ s, r: e.getBoundingClientRect() })));
        for (const { s, r } of parts) {
          if (r.left < box.left || r.right > box.right || r.top < box.top || r.bottom > box.bottom) found.push(`${s} outside (${Math.round(r.right - box.right)} px)`);
          if (s.includes('search') && r.width < 80) found.push(`search only ${Math.round(r.width)} px`);
          if (s.includes('btn') && r.height > 45) found.push(`${s} wraps its text`);
        }
        parts.forEach((a, i) => parts.slice(i + 1).forEach(b => {
          if (a.r.left < b.r.right - 0.5 && b.r.left < a.r.right - 0.5 && a.r.top < b.r.bottom - 0.5 && b.r.top < a.r.bottom - 0.5) found.push(`${a.s} covers ${b.s}`);
        }));
        const [download, recover] = ['download', 'recover'].map(b => bar.querySelector(`.recovery-toolbar-btn-${b}`)!.getBoundingClientRect().top);
        if (download !== recover) found.push('buttons not on one line');
        return parts.length < 3 ? ['parts missing'] : found;
      });
      await page.screenshot({ path: test.info().outputPath(`${width}.png`), clip: { x: 540, y: 270, width: width - 540, height: 160 } });
      expect.soft(wrong, `${width} px`).toEqual([]);
    }
  });
}
