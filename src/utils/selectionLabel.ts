// Recovery item-list counter. A folder tick resolves its ids in the background (unticks are
// instant, see folderTicks); until every tick settles the running Set size is not the selection, so it is never shown as one.
export interface PendingFolder {
  /** Item count from the folder row, when known. */
  count?: number;
}

export function selectionLabel(args: { selected: number; total: number; pending: PendingFolder[] }): string | null {
  const { selected, total, pending } = args;
  if (pending.length) {
    if (pending.some((p) => p.count == null)) return 'Selecting items…';
    const n = pending.reduce((sum, p) => sum + (p.count ?? 0), 0);
    return `Selecting ${n.toLocaleString()} item${n === 1 ? '' : 's'}…`;
  }
  return selected > 0 ? `${selected.toLocaleString()} / ${total.toLocaleString()} selected` : null;
}
