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
    expect(selectionLabel({ selected: 999, total: 4000, pending: [] })).toBe(`999 selected · ${(4000).toLocaleString()} in view`);
    expect(selectionLabel({ selected: 0, total: 4000, pending: [] })).toBeNull();
  });
  // Big-Real (1,355 items) read "1,405 / 1,355 selected": the selection spans the whole mailbox (50 picked
  // elsewhere), the total is only the open folder. Never put one over the other as if it were a fraction.
  it('never shows a mailbox-wide selection as a fraction of the open folder', () => {
    expect(selectionLabel({ selected: 1405, total: 1355, pending: [] }))
      .toBe(`${(1405).toLocaleString()} selected · ${(1355).toLocaleString()} in view`);
  });
  // Big-Real: 1,355 messages ticked here + 50 picked in other folders. Say where the rest are.
  it('says how many selected items sit in other folders', () => {
    expect(selectionLabel({ selected: 1405, total: 1355, here: 1355, pending: [] }))
      .toBe(`${(1405).toLocaleString()} selected · ${(1355).toLocaleString()} here · 50 in other folders`);
    expect(selectionLabel({ selected: 1, total: 9, here: 0, pending: [] })).toBe('1 selected · 0 here · 1 in another folder');
    expect(selectionLabel({ selected: 40, total: 70, here: 40, pending: [] })).toBe('40 / 70 selected');
  });
});
