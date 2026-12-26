import { test, expect, type Page } from '@playwright/test';
import { child, fixture, resource, routePath, snapshot } from './chatFixture';

const archive = '30000000-0000-0000-0000-000000000009';
const list = (content: object[]) => ({ content, total: content.length, totalElements: content.length, totalPages: 1, size: 50, number: 1, page: 1, hasMore: false });
const mail = (itemType: string) => ({ id: 'm', snapshotId: snapshot, externalId: 'm', itemType, name: 'Quarterly numbers and the plan for next year', folderPath: 'Inbox/Projects 2026', contentSize: 10,
  isDeleted: false, createdAt: '2026-11-01T10:00:00Z', metadata: { enrich_status: 'enriched', raw: { subject: 'Quarterly numbers and the plan for next year',
    from: { emailAddress: { name: 'Synthetic Sender', address: 'synthetic.sender@example.invalid' } }, toRecipients: [{ emailAddress: { name: 'Synthetic Person', address: 'person@example.invalid' } }],
    receivedDateTime: '2026-10-30T10:00:00Z', bodyPreview: 'Please read this before Friday', body: { contentType: 'text', content: 'Please read this before Friday. '.repeat(30) } } } });
const contact = { ...mail('USER_CONTACT'), name: 'Synthetic Contact', folderPath: 'Contacts', metadata: { raw: { displayName: 'Synthetic Contact', emailAddresses: [{ address: 'synthetic.contact@example.invalid' }], companyName: 'Synthetic company' } } };

// What each tab shows of an opened item, and where.
const views: Record<string, { tab: string; preview: string; open: (page: Page) => Promise<void> }> = {
  mail: { tab: 'mail', preview: '.panel-right', open: page => page.locator('.email-item-row').first().click() },
  archive: { tab: 'mail', preview: '.panel-right', open: async page => {
    await page.locator('.archive-folder-item').first().click();
    await page.locator('.email-item-row').first().click();
  } },
  contacts: { tab: 'contacts', preview: '.panel-right', open: page => page.locator('.panel-middle').getByText('Synthetic Contact').first().click() },
  planner: { tab: '', preview: '.panel-right', open: page => page.getByText('Order boxes').click() },
  calendar: { tab: 'calendar', preview: '.cal-detail-modal', open: async page => {
    await page.locator('.cal-day-event-label').first().click();
    if (!await page.locator('.cal-detail-modal').isVisible()) await page.locator('.cal-hover-subject-btn').first().click();
  } },
  chats: { tab: 'chats', preview: '.chat-item-row', open: page => page.locator('.chat-item-row').first().click() },
};

async function serve(page: Page, name: string) {
  await fixture(page);
  const point = (id: string) => ({ snapshotId: id, childResourceId: child, itemCount: 1, bytesTotal: 10, createdAt: '2026-11-01T10:00:00Z' });
  await page.route('**/content-snapshots**', route => route.fulfill({ json: { resourceId: resource, snapshotCount: 1,
    byContent: { mail: point(snapshot), contacts: point(snapshot), calendar: point(snapshot), chats: point(snapshot), archive: point(archive), onedrive: null } } }));
  await page.route('**/snapshots/folders**', route => route.fulfill({ json: list([{ path: 'Inbox', count: 1 }, { path: 'Inbox/Projects 2026', count: 1234 }]) }));
  await page.route('**/snapshots/*/mail**', route => route.fulfill({ json: list([mail(route.request().url().includes('source=archive') ? 'ARCHIVE_ITEM' : 'EMAIL')]) }));
  await page.route('**/snapshots/*/contacts**', route => route.fulfill({ json: list([contact]) }));
  const today = new Date().toISOString().slice(0, 10);
  await page.route('**/snapshots/*/calendar?*', route => route.fulfill({ json: list([{ id: 'e', subject: 'Planning', name: 'Planning', snapshotId: snapshot, eventType: 'Meeting',
    start: `${today}T10:00:00Z`, end: `${today}T11:00:00Z`, folderPath: 'Calendar' }]) }));
  if (name !== 'planner') return;
  await page.route('**/with-backups**', route => route.fulfill({ json: { items: [{ id: resource, kind: 'planner', provider: 'm365', external_id: 'x', name: 'Synthetic group Planner', data: {}, storage_bytes: 100 }] } }));
  await page.route('**/snapshots/*/items**', route => route.fulfill({ json: list([
    { id: 'p', itemType: 'PLANNER_PLAN', externalId: 'P', name: 'Office move', metadata: {} },
    { id: 't', itemType: 'PLANNER_TASK', externalId: 'T', name: 'Order boxes', metadata: { planId: 'P', raw: { title: 'Order boxes' } } }]) }));
}

for (const [name, view] of Object.entries(views)) for (const theme of ['light', 'dark']) {
  test(`an opened item is readable at laptop widths: ${name}, ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await serve(page, name);
    await page.addInitScript(value => localStorage.setItem('tm-theme', value), theme);
    await page.goto(routePath.replace('&tab=chats', view.tab && `&tab=${view.tab}`));
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await view.open(page);
    await expect(page.locator(view.preview).first()).toBeVisible();
    for (const width of [1280, 1360, 1440, 1920]) {
      await page.setViewportSize({ width, height: 800 });
      const sizes = await page.evaluate(preview => {
        const of = (selector: string) => document.querySelector(selector);
        const wide = (selector: string) => Math.round(of(selector)?.getBoundingClientRect().width ?? 0);
        const pane = of(preview)!, box = pane.getBoundingClientRect();
        return { preview: Math.round(box.width), outside: box.right > innerWidth || (of('.three-panel-layout')?.getBoundingClientRect().right ?? 0) + 0.5 < (pane.closest('.three-panel-layout') ? box.right : 0),
          // Folder names of which less than 60 px (or the whole name) can be read: covered by their count, or out of the column.
          hidden: [...document.querySelectorAll('.panel-left .folder-item')].filter(row => {
            const name = row.querySelector('.folder-name, .folder-name-btn'), count = row.querySelector('.folder-count');
            if (!name) return false;
            const text = document.createRange(); text.selectNodeContents(name);
            const seen = text.getBoundingClientRect(), end = Math.min(seen.right, row.closest('.panel-left')!.getBoundingClientRect().right, count?.getBoundingClientRect().left ?? Infinity);
            return end - seen.left < Math.min(60, seen.width - 1);
          }).map(row => row.textContent),
          cut: pane.scrollWidth - pane.clientWidth, folders: wide('.panel-left'), list: wide('.panel-middle'), resources: wide('.resource-list-panel') };
      }, view.preview);
      await page.screenshot({ path: test.info().outputPath(`${width}.png`) });
      expect.soft(sizes.preview, `preview at ${width} px`).toBeGreaterThanOrEqual(380);
      expect.soft(sizes.outside, `outside at ${width} px`).toBe(false);
      expect.soft(sizes.cut, `cut at ${width} px`).toBeLessThanOrEqual(1);
      if (view.preview !== '.panel-right') continue;
      expect.soft(sizes.hidden, `folder names at ${width} px`).toEqual([]);
      expect.soft(sizes.folders, `folders at ${width} px`).toBeGreaterThanOrEqual(140);
      expect.soft(sizes.list, `list at ${width} px`).toBeGreaterThanOrEqual(200);
    }
  });
}
