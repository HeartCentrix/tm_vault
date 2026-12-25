// Recovery selection at any scale. A ticked folder is sent as its PATH: the server expands it, subfolders
// included, in one indexed query (shared/folder_resolver.py), so a 300k-item folder never travels to the
// browser or back as ids. Only rows picked one by one are ids; rows unticked inside a ticked folder are
// exclusions. The count comes from the folder counts the server already returns.

const MANY = 8; // fewer ticks than this are quicker compared one by one

/** `path` is the folder or under it (`/A` covers `/A/B`, never `/A-2`). */
export function isCovered(path: string | undefined, ticked: Iterable<string>): boolean {
  if (path === undefined) return false;
  if (ticked instanceof Set && ticked.size > MANY) { // look the path and its parents up, not every tick
    if (ticked.has(path)) return true;
    for (let i = path.lastIndexOf('/'); i >= 0; i = i ? path.lastIndexOf('/', i - 1) : -1) {
      if (ticked.has(path.slice(0, i)) || ticked.has(path.slice(0, i + 1))) return true;
    }
    return false;
  }
  for (const t of ticked) {
    if (path === t || path.startsWith(t.replace(/\/+$/, '') + '/')) return true;
  }
  return false;
}

export interface FolderScope {
  folderPaths: string[];
  itemIds: string[];
  excludedItemIds: string[];
  count: number;
}

export function folderScope(args: {
  ticked: Iterable<string>;
  selectedIds: Iterable<string>;
  /** Folder of a row the user has seen (undefined: never loaded, so never under a folder tick). */
  folderOf: (id: string) => string | undefined;
  excluded: Iterable<string>;
  /** Item count per stored folder path (not rolled up). */
  folders: Array<{ path: string; count?: number }>;
}): FolderScope {
  const ticked = [...args.ticked];
  // A folder ticked inside another ticked folder adds nothing.
  const roots = ticked.filter(t => !ticked.some(o => o !== t && isCovered(t, [o])));
  const inRoots = new Set(roots);
  const covered = (id: string) => isCovered(args.folderOf(id), inRoots);
  const itemIds = [...args.selectedIds].filter(id => !covered(id));
  const excludedItemIds = [...args.excluded].filter(covered);
  const inFolders = args.folders.reduce((n, f) => n + (isCovered(f.path, inRoots) ? f.count ?? 0 : 0), 0);
  return { folderPaths: roots, itemIds, excludedItemIds, count: inFolders + itemIds.length - excludedItemIds.length };
}

/** A folder list holds only folders with items of their own; give every listed folder its missing parents
 *  (counted with everything listed under them) so a tree shows `/A/B/Inbox` under `A` and `B`, not as a
 *  bare "Inbox" indented under whatever row came before. */
export function withParentFolders<F extends { path: string; count: number }>(folders: F[]): F[] {
  const known = new Set(folders.map(f => f.path));
  const added = new Map<string, number>();
  for (const f of folders) {
    const parts = f.path.split('/');
    for (let i = parts.length - 1; i >= 1; i--) {
      const parent = parts.slice(0, i).join('/');
      if (!parent || known.has(parent)) continue;
      added.set(parent, (added.get(parent) ?? 0) + f.count);
    }
  }
  return [...folders, ...[...added].map(([path, count]) => ({ path, count }) as F)];
}

// A recursive folder tick is one inclusion. Keeping a second tick on a
// descendant would silently reselect it when the parent is cleared.
export function toggleFolderRoot(current: Set<string>, path: string): Set<string> {
  if (!path.trim() || (!current.has(path) && isCovered(path, current))) return current;
  const next = new Set([...current].filter(p => !isCovered(p, [path])));
  if (!current.has(path)) next.add(path);
  return next;
}

// Index paths once, avoiding a scan of every selected item for each checkbox.
export function folderChecks(ticked: Set<string>, pickedPaths: Iterable<string>, excludedPaths: Iterable<string>) {
  function ancestors(paths: Iterable<string>) {
    const result = new Set<string>();
    for (const path of paths) {
      if (!path || result.has(path)) continue;
      result.add(path);
      for (let i = path.lastIndexOf('/'); i > 0; i = path.lastIndexOf('/', i - 1)) {
        result.add(path.slice(0, i));
      }
      if (path.startsWith('/')) result.add('/');
    }
    return result;
  }
  const picked = ancestors([...ticked, ...pickedPaths]);
  const excluded = ancestors(excludedPaths);
  return (path: string) => {
    const covered = isCovered(path, ticked);
    return {
      checked: covered && !excluded.has(path),
      partial: covered ? excluded.has(path) : picked.has(path),
      inherited: covered && !ticked.has(path),
    };
  };
}
