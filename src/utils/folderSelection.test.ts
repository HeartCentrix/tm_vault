import { describe, expect, it } from 'vitest';
import { folderChecks, toggleFolderRoot, folderScope, isCovered, withParentFolders } from './folderSelection';

// TM-scale folders (a 317k-message shared inbox) must never be enumerated in the browser: a folder tick is
// sent as its path and the server expands it (with subfolders); only hand-picked rows travel as ids.
const folders = [
  { path: '/Inbox', count: 900 }, { path: '/Inbox/Projects', count: 100 },
  { path: '/Inbox-Old', count: 5 }, { path: '/Sent Items', count: 300 },
];
const at: Record<string, string> = { a: '/Inbox', b: '/Inbox/Projects', s: '/Sent Items', o: '/Inbox-Old' };

describe('folderScope', () => {
  it('a ticked folder is one path, counted with its subfolders, and its rows are not sent as ids', () => {
    const scope = folderScope({ ticked: ['/Inbox'], selectedIds: ['a', 'b'], folderOf: id => at[id], excluded: [], folders });
    expect(scope).toEqual({ folderPaths: ['/Inbox'], itemIds: [], excludedItemIds: [], count: 1000 });
  });
  it('rows picked outside ticked folders stay ids and add to the count; a same-prefix sibling is not covered', () => {
    const scope = folderScope({ ticked: ['/Inbox'], selectedIds: ['a', 's', 'o'], folderOf: id => at[id], excluded: [], folders });
    expect(scope.itemIds.sort()).toEqual(['o', 's']);
    expect(scope.count).toBe(1002);
  });
  it('rows unticked inside a ticked folder are exclusions and come off the count', () => {
    const scope = folderScope({ ticked: ['/Inbox'], selectedIds: [], folderOf: id => at[id], excluded: ['b', 's'], folders });
    expect(scope.excludedItemIds).toEqual(['b']);
    expect(scope.count).toBe(999);
  });
  it('a folder ticked inside another ticked folder is not sent or counted twice', () => {
    const scope = folderScope({ ticked: ['/Inbox/Projects', '/Inbox'], selectedIds: [], folderOf: id => at[id], excluded: [], folders });
    expect(scope.folderPaths).toEqual(['/Inbox']);
    expect(scope.count).toBe(1000);
  });
  it('nothing ticked: plain ids, counted one by one', () => {
    expect(folderScope({ ticked: [], selectedIds: ['a', 's'], folderOf: id => at[id], excluded: [], folders }))
      .toEqual({ folderPaths: [], itemIds: ['a', 's'], excludedItemIds: [], count: 2 });
  });
});

describe('isCovered', () => {
  it('matches the folder and its subfolders only', () => {
    expect(isCovered('/Inbox/Projects', ['/Inbox'])).toBe(true);
    expect(isCovered('/Inbox', ['/Inbox'])).toBe(true);
    expect(isCovered('/Inbox-Old', ['/Inbox'])).toBe(false);
    expect(isCovered(undefined, ['/Inbox'])).toBe(false);
  });
});

// tmv-a 2026-12-10: the shared mailbox's restore-test folders hold mail only in their leaf "Inbox"; the
// tree listed just those leaves, so it read as a column of nested "Inbox" rows under TMV-LOAD.
describe('withParentFolders', () => {
  it('adds every missing parent of a listed folder, counted with what is under it', () => {
    const out = withParentFolders([
      { path: '/TMV-LOAD', count: 200592 },
      { path: '/TMV-FOLDER 1/TMV-RC 0744/Inbox', count: 20 },
      { path: '/TMV-FOLDER 1/TMV-RC 0744/TMV-RC 0656/Inbox', count: 20 },
    ]);
    const byPath = Object.fromEntries(out.map(f => [f.path, f.count]));
    expect(byPath).toEqual({
      '/TMV-LOAD': 200592,
      '/TMV-FOLDER 1': 40, '/TMV-FOLDER 1/TMV-RC 0744': 40, '/TMV-FOLDER 1/TMV-RC 0744/TMV-RC 0656': 20,
      '/TMV-FOLDER 1/TMV-RC 0744/Inbox': 20, '/TMV-FOLDER 1/TMV-RC 0744/TMV-RC 0656/Inbox': 20,
    });
  });
  it('leaves a complete list and paths without a leading slash alone', () => {
    const list = [{ path: 'Contacts', count: 3 }, { path: 'Contacts/Work', count: 2 }];
    expect(withParentFolders(list)).toEqual(list);
  });
});

it('collapses redundant roots without selecting prefix siblings or reviving children on clear', () => {
  const selected = toggleFolderRoot(new Set(['/Inbox/Projects', '/Inbox-Old']), '/Inbox');
  expect([...selected]).toEqual(['/Inbox-Old', '/Inbox']);
  expect(toggleFolderRoot(selected, '/Inbox/Projects')).toBe(selected);
  expect([...toggleFolderRoot(selected, '/Inbox')]).toEqual(['/Inbox-Old']);
  expect(toggleFolderRoot(selected, ' ')).toBe(selected);
});

it('shows partial parent and inherited checks for explicit picks and exclusions', () => {
  const state = folderChecks(new Set(['/Inbox']), ['/Sent/Work'], ['/Inbox/Projects']);
  expect(state('/Inbox')).toEqual({ checked: false, partial: true, inherited: false });
  expect(state('/Inbox/Projects')).toEqual({ checked: false, partial: true, inherited: true });
  expect(state('/Inbox/Other')).toEqual({ checked: true, partial: false, inherited: true });
  expect(state('/Inbox-Old')).toEqual({ checked: false, partial: false, inherited: false });
  expect(state('/Sent').partial).toBe(true);
  expect(state('/').partial).toBe(true);
});

describe('many ticks', () => {
  it('a set of ticks answers like a list of ticks', () => {
    const ticks = ['/', '/Inbox/', 'A/B', 'A/lists'];
    const paths = ['', '/', '/x', '/Inbox', '/Inbox/a', 'A', 'A/B', 'A/B/c', 'A/Bc', 'A/lists/x', 'Inbox'];
    const others = Array.from({ length: 20 }, (_, i) => `Other ${i}`);
    for (const one of ticks) for (const p of paths) expect([p, isCovered(p, new Set([one, ...others]))]).toEqual([p, isCovered(p, [one])]);
  });
  it('600 ticked subsites over 100,000 folders are counted at once', () => {
    const many = Array.from({ length: 100_000 }, (_, i) => ({ path: `Site ${i % 600}/lists/Documents/Folder ${i}`, count: 1 }));
    const ticked = new Set(Array.from({ length: 600 }, (_, i) => `Site ${i}`));
    const t0 = performance.now();
    const scope = folderScope({ ticked, selectedIds: [], folderOf: () => undefined, excluded: [], folders: many });
    expect(scope.count).toBe(100_000);
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});
