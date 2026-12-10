// Recovery item-list counter. A folder tick resolves its ids in the background (unticks are
// instant, see folderTicks); until every tick settles the running Set size is not the selection, so it is never shown as one.
export interface PendingFolder {
  /** Item count from the folder row, when known. */
  count?: number;
}

export function selectionLabel(args: {
  selected: number; total: number; pending: PendingFolder[];
  /** Of `selected`, how many are in the open view (when known). */
  here?: number;
}): string | null {
  const { selected, total, pending, here } = args;
  if (pending.length) {
    if (pending.some((p) => p.count == null)) return 'Selecting items…';
    const n = pending.reduce((sum, p) => sum + (p.count ?? 0), 0);
    return `Selecting ${n.toLocaleString()} item${n === 1 ? '' : 's'}…`;
  }
  // The selection can span other folders; `total` is only the open view, so never show one over the other.
  if (selected <= 0) return null;
  if (here === undefined) return `${selected.toLocaleString()} selected · ${total.toLocaleString()} in view`;
  const elsewhere = selected - here;
  if (elsewhere <= 0) return `${selected.toLocaleString()} / ${total.toLocaleString()} selected`;
  return `${selected.toLocaleString()} selected · ${here.toLocaleString()} here · ${elsewhere.toLocaleString()} in `
    + (elsewhere === 1 ? 'another folder' : 'other folders');
}
