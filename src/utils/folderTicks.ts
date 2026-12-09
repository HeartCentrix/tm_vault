// Recovery folder checkboxes: a tick resolves the folder's item ids in the background.
// Tokens make the latest user action win: an untick (or a reset) drops any walk in flight,
// and rows the user changed while it loaded keep the user's choice.
export function folderTicks() {
  let seq = 0;
  const live = new Map<string, number>();         // folder → token of its current walk
  const touched = new Map<string, Set<string>>(); // folder → rows changed during that walk
  const added = new Map<string, string[]>();      // folder → ids its finished walk added

  return {
    /** Tick: returns the walk's token. */
    start(folder: string): number {
      live.set(folder, ++seq);
      touched.set(folder, new Set());
      added.delete(folder);
      return seq;
    },
    walking(folder: string, token: number): boolean {
      return live.get(folder) === token && touched.has(folder);
    },
    /** A row was ticked/unticked by hand. */
    touch(id: string) {
      for (const rows of touched.values()) rows.add(id);
    },
    /** Walk result: ids to add, or null when the tick was undone/superseded meanwhile. */
    finish(folder: string, token: number, ids: string[]): string[] | null {
      if (!this.walking(folder, token)) return null;
      const rows = touched.get(folder)!;
      touched.delete(folder);
      const keep = ids.filter((id) => !rows.has(id));
      added.set(folder, keep);
      return keep;
    },
    /** Untick: cancels a walk in flight; returns the ids the folder added (to remove, no fetch). */
    stop(folder: string): string[] {
      live.delete(folder);
      touched.delete(folder);
      const ids = added.get(folder) ?? [];
      added.delete(folder);
      return ids;
    },
    /** Selection cleared (snapshot / tab / folder change): every walk in flight is dropped. */
    reset() {
      live.clear();
      touched.clear();
      added.clear();
    },
  };
}

/** Copy of `set` minus `items` (React state updates). */
export function without<T>(set: Set<T>, items: Iterable<T>): Set<T> {
  const next = new Set(set);
  for (const item of items) next.delete(item);
  return next;
}
