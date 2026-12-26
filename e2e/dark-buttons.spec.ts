import { test, expect, type Page } from '@playwright/test';
import { child, fixture, resource, routePath, snapshot } from './chatFixture';

const list = (content: object[]) => ({ content, total: content.length, totalElements: content.length, totalPages: 1, size: 50, number: 1, page: 1, hasMore: false });
const raw = (body: string) => ({ subject: 'Synthetic mail', from: { emailAddress: { name: 'Sender' } }, hasAttachments: true, bodyPreview: 'Hello', ...(body && { body: { contentType: 'html', content: body } }) });
const mail = (body: string) => ({ id: 'm', snapshotId: snapshot, externalId: 'm', itemType: 'EMAIL', name: 'Synthetic mail', folderPath: 'Inbox', contentSize: 10, isDeleted: false,
  createdAt: '2026-11-01T10:00:00Z', hasAttachments: true, metadata: { raw: raw(body) } });

/** Contrast of every visible button's text, resting and under the mouse; page colours are read as drawn. */
async function contrasts(page: Page) {
  const read = () => page.evaluate(() => [...document.querySelectorAll('.recovery-content-panel button')].filter(b => b.textContent!.trim() && !(b as HTMLButtonElement).disabled && b.getBoundingClientRect().width)
    .map(b => {
      const rgba = (c: string) => { const n = c.match(/[\d.]+/g)!.map(Number); return n.length > 3 ? n : [...n, 1]; };
      let bg = [255, 255, 255];
      const chain: Element[] = [];
      for (let e: Element | null = b; e; e = e.parentElement) chain.unshift(e);
      for (const e of chain) { const [r, g, bl, a] = rgba(getComputedStyle(e).backgroundColor); bg = [r, g, bl].map((v, i) => v * a + bg[i] * (1 - a)); }
      const light = (c: number[]) => { const [r, g, bl] = c.map(v => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
      const [x, y] = [light(rgba(getComputedStyle(b).color).slice(0, 3)), light(bg)];
      return { text: b.textContent!.trim().slice(0, 40), ratio: Math.round((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) * 10) / 10 };
    }));
  await page.waitForTimeout(400); // colour transitions
  const all = await read();
  for (const button of await page.getByRole('button', { name: /^Retry/ }).all()) {
    await button.hover();
    await page.waitForTimeout(400);
    all.push(...(await read()).filter(b => b.text.startsWith('Retry')).map(b => ({ ...b, text: `${b.text} (mouse over)` })));
  }
  return all;
}

const cases: Record<string, { retry: string; setup: (page: Page) => Promise<void>; tab?: string; open?: string }> = {
  'attachments of a mail': { retry: 'Retry attachments', open: '.email-item-row', setup: async page => {
    await page.route('**/snapshots/*/mail**', route => route.fulfill({ json: list([mail('<p>Hello</p>')]) }));
    await page.route('**/items/m/attachments**', route => route.fulfill({ status: 500, json: {} }));
  } },
  'inline images of a mail': { retry: 'Retry inline images', open: '.email-item-row', setup: async page => {
    await page.route('**/snapshots/*/mail**', route => route.fulfill({ json: list([mail('<p>Hello <img src="cid:pic"></p>')]) }));
    await page.route('**/items/m/attachments**', route => route.fulfill({ json: [{ id: 'pic', name: 'pic.png', size: 10, contentType: 'image/png', contentId: 'pic', isInline: true, resolved: true, sourceUrl: null }] }));
    await page.route('**/items/pic/**', route => route.fulfill({ status: 500, json: {} }));
  } },
  'text of a mail': { retry: 'Retry', open: '.email-item-row', setup: async page => {
    await page.route('**/snapshots/*/mail**', route => route.fulfill({ json: list([mail('')]) }));
    await page.route('**/items/m', route => route.fulfill({ status: 500, json: {} }));
    await page.route('**/items/m/attachments**', route => route.fulfill({ json: [] }));
  } },
  'list of a mailbox': { retry: 'Retry loading items', setup: page => page.route('**/snapshots/*/mail**', route => route.fulfill({ status: 500, json: {} })) },
  'folders of a mailbox': { retry: 'Retry folder list', setup: async page => {
    await page.route('**/snapshots/*/mail**', route => route.fulfill({ json: list([mail('<p>Hello</p>')]) }));
    await page.route('**/snapshots/folders**', route => route.fulfill({ status: 500, json: {} }));
  } },
};
for (const [name, c] of Object.entries(cases)) {
  test(`dark mode: every button can be read when this fails to load: ${name}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 850 });
    await fixture(page);
    await page.route('**/content-snapshots**', route => route.fulfill({ json: { resourceId: resource, snapshotCount: 1, byContent: {
      mail: { snapshotId: snapshot, childResourceId: child, itemCount: 1, bytesTotal: 10, createdAt: '2026-11-01T10:00:00Z' } } } }));
    await page.route('**/snapshots/folders**', route => route.fulfill({ json: list([{ path: 'Inbox', count: 1 }]) }));
    await c.setup(page);
    await page.addInitScript(() => localStorage.setItem('tm-theme', 'dark'));
    await page.goto(routePath.replace('tab=chats', 'tab=mail'));
    if (c.open) await page.locator(c.open).first().click();
    await expect(page.getByRole('button', { name: c.retry, exact: true })).toBeVisible();
    const found = await contrasts(page);
    await page.screenshot({ path: test.info().outputPath('dark.png') });
    expect(found.filter(b => b.ratio < 4.5)).toEqual([]);
  });
}
