import { describe, expect, it } from 'vitest';
import { selectionLabel } from './selectionLabel';

// Ticking a ~1k-item folder filled the selection 50 ids (the loaded page) at a time, so the counter read
// 50, then crept to 1,000 — a partial number shown as if final. While a folder resolves, say so instead.
describe('selectionLabel', () => {
  it('shows the folder total at once while its items are being selected', () => {
    expect(selectionLabel({ selected: 50, total: 4000, pending: [{ count: 1000 }] }))
      .toBe(`Selecting ${(1000).toLocaleString()} items…`);
    expect(selectionLabel({ selected: 0, total: 9, pending: [{ count: 1 }] })).toBe('Selecting 1 item…');
  });
  it('never invents a number it does not know', () => {
    expect(selectionLabel({ selected: 50, total: 4000, pending: [{}] })).toBe('Selecting items…');
    expect(selectionLabel({ selected: 50, total: 4000, pending: [{ count: 1000 }, {}] })).toBe('Selecting items…');
  });
  it('shows the settled count once nothing is pending', () => {
    expect(selectionLabel({ selected: 999, total: 4000, pending: [] })).toBe(`999 / ${(4000).toLocaleString()} selected`);
    expect(selectionLabel({ selected: 0, total: 4000, pending: [] })).toBeNull();
  });
});
