import { expect, it } from 'vitest';
import { pageCoverage, selectLoadedRows } from './pageSelection';

const rows = [{ id: 'a', folderPath: '/inbox' }, { id: 'b', folderPath: '/other' }];

it('does not claim an unloaded page or use unrelated selections to fill gaps', () => {
  expect(pageCoverage(rows, new Set(['a', 'b']), 3)).toEqual({ checked: false, partial: true });
  expect(pageCoverage(rows, new Set(['a', 'c']), 2)).toEqual({ checked: false, partial: true });
  expect(pageCoverage(rows, new Set(['c', 'd']), 2)).toEqual({ checked: false, partial: false });
  expect(pageCoverage([...rows, rows[0]], new Set(['a', 'b']), 3).checked).toBe(false);
  expect(pageCoverage(rows, new Set(['a', 'b']), 2).checked).toBe(true);
  expect(pageCoverage(rows, new Set(), 1000, true).checked).toBe(true);
});

it('keeps other pages and folder exclusions when selecting or clearing loaded results', () => {
  const folders = new Set(['/inbox']);
  const added = selectLoadedRows(rows, true, new Set(['old']), new Set(['a', 'excluded']), folders);
  expect([...added.ids]).toEqual(['old', 'a', 'b']);
  expect([...added.exclusions]).toEqual(['excluded']);
  const cleared = selectLoadedRows(rows, false, added.ids, added.exclusions, folders);
  expect([...cleared.ids]).toEqual(['old']);
  expect([...cleared.exclusions]).toEqual(['excluded', 'a']);
  expect(added.ids.size).toBe(3);
});
