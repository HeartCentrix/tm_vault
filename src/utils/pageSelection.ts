import { isCovered } from './folderSelection';

type Row = { id: string; folderPath?: string | null };

// A count alone cannot prove coverage. A previous page or search may
// have selected the same number of completely different rows.
export function pageCoverage(rows: Row[], selected: Set<string>, total: number, whole = false) {
  const ids = new Set(rows.map(row => row.id));
  const picked = [...ids].filter(id => selected.has(id)).length;
  const checked = whole || (picked > 0 && picked === ids.size && picked >= total);
  return { checked, partial: !checked && picked > 0 };
}

// Explicit selection of a loaded subset must never expand to the whole
// folder. Clearing covered rows records exclusions for server expansion.
export function selectLoadedRows(rows: Row[], checked: boolean, selected: Set<string>,
                                 excluded: Set<string>, folders: Set<string>) {
  const ids = new Set(selected);
  const exclusions = new Set(excluded);
  for (const row of rows) {
    if (checked) {
      ids.add(row.id);
      exclusions.delete(row.id);
    } else {
      ids.delete(row.id);
      if (isCovered(row.folderPath ?? '', folders)) exclusions.add(row.id);
    }
  }
  return { ids, exclusions };
}
