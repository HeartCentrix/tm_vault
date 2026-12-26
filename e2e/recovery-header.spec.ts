import { test, expect } from '@playwright/test';
import { fixture, resource, routePath } from './chatFixture';

const people = {
  short: { name: 'Synthetic person', email: 'person@example.invalid' },
  'long, with its last backup': { name: 'Synthetic Person With A Long Name', email: 'synthetic.person.long@example-tenant.invalid', last_backup_at: '2026-11-01T10:00:00Z' },
};
for (const [kind, person] of Object.entries(people)) {
  test(`the header shows all of the versions box at laptop widths: ${kind}`, async ({ page }) => {
    await fixture(page);
    await page.route('**/with-backups**', route => route.fulfill({ json: { items: [{ id: resource, kind: 'entra_user', provider: 'm365', data: {}, storage_bytes: 100, ...person }] } }));
    const day = (n: number) => `2026-11-0${n}`;
    await page.route('**/storage-summary**', route => route.fulfill({ json: { resourceId: resource, subtreeSize: 4e12, totalBytes: 4e12, deltas: { week: 3e12, month: 4e12, year: 4e12 },
      dailySeries: [1, 2, 3, 4].map(n => ({ date: day(n), bytesAdded: n * 1e9, isFuture: false })) } }));
    await page.goto(routePath);
    await expect(page.locator('.bss-chart')).toBeVisible();
    for (const width of [1280, 1360, 1440, 1920]) {
      await page.setViewportSize({ width, height: 800 });
      const wrong = await page.locator('.recovery-header').evaluate(header => {
        const found: string[] = [], box = header.getBoundingClientRect();
        const text = (e: Element) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); };
        const parts = ['.resource-avatar', '.resource-name', '.resource-email', '.last-backup-info', '.bss-root', '.snapshot-count']
          .flatMap(s => [...header.querySelectorAll(s)].map(e => ({ s, r: s.startsWith('.resource-') || s === '.last-backup-info' ? text(e) : e.getBoundingClientRect() })));
        parts.forEach((a, i) => {
          if (a.s !== '.resource-avatar' && (a.r.left < box.left || a.r.right > box.right + 0.5 || a.r.bottom > box.bottom)) found.push(`${a.s} outside (${Math.round(a.r.right - box.right)} px)`);
          for (const b of parts.slice(i + 1)) if (a.r.left < b.r.right - 1 && b.r.left < a.r.right - 1 && a.r.top < b.r.bottom - 1 && b.r.top < a.r.bottom - 1) found.push(`${a.s} covers ${b.s}`);
        });
        if (header.querySelector('.bss-chart')!.getBoundingClientRect().width < 150) found.push('chart too small');
        return found;
      });
      await page.screenshot({ path: test.info().outputPath(`${width}.png`), clip: { x: 220, y: 115, width: width - 220, height: 260 } });
      expect.soft(wrong, `${width} px`).toEqual([]);
    }
  });
}
