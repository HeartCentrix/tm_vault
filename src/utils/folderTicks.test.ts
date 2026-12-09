import { describe, expect, it } from 'vitest';
import { folderTicks } from './folderTicks';

// A folder tick resolves its ids in the background. Un-ticking must be instant and must win over
// that walk: the walk's late result is dropped, and the ids it already added come straight back out.
describe('folderTicks', () => {
  it('select then unselect while loading ends at 0 selected; the late page is ignored', () => {
    const ticks = folderTicks();
    const selected = new Set<string>();
    const g = ticks.start('Inbox');
    ['v1', 'v2'].forEach((id) => selected.add(id));            // visible rows tick at once
    expect(ticks.walking('Inbox', g)).toBe(true);
    for (const id of [...ticks.stop('Inbox'), 'v1', 'v2']) selected.delete(id);  // instant untick
    expect(ticks.walking('Inbox', g)).toBe(false);
    expect(ticks.finish('Inbox', g, ['v1', 'v2', 'h1', 'h2'])).toBeNull();   // late result
    expect(selected.size).toBe(0);
  });

  it('unselect after loading removes every id the folder added, with no fetch', () => {
    const ticks = folderTicks();
    const g = ticks.start('Inbox');
    expect(ticks.finish('Inbox', g, ['a', 'b', 'c'])).toEqual(['a', 'b', 'c']);
    expect(ticks.stop('Inbox')).toEqual(['a', 'b', 'c']);
    expect(ticks.stop('Inbox')).toEqual([]);
  });

  it('a row the user changed while the folder loaded keeps the user’s choice', () => {
    const ticks = folderTicks();
    const g = ticks.start('Inbox');
    ticks.touch('b');                                          // un-ticked mid-load
    expect(ticks.finish('Inbox', g, ['a', 'b', 'c'])).toEqual(['a', 'c']);
  });

  it('a re-tick supersedes the earlier walk; reset drops every walk', () => {
    const ticks = folderTicks();
    const g1 = ticks.start('Inbox');
    ticks.stop('Inbox');
    const g2 = ticks.start('Inbox');
    expect(ticks.finish('Inbox', g1, ['old'])).toBeNull();
    expect(ticks.finish('Inbox', g2, ['new'])).toEqual(['new']);
    const g3 = ticks.start('Sent');
    ticks.reset();
    expect(ticks.finish('Sent', g3, ['x'])).toBeNull();
  });
});
