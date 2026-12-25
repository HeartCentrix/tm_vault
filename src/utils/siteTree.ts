// The sites inside one SharePoint backup. Every stored folder is "<label>/lists/<list or library>/…"; the
// label is the site's title, below the first level the path of titles ("Projects/Archive"). A path does not
// say which label is the main site, or where a title that holds "/" ends: the backup's list rows do.
import { isCovered } from './folderSelection';

export interface SiteListRow {
  id: string;
  name: string;
  folderPath?: string | null;
  createdAt?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  metadata?: Record<string, any>;
}

export interface SiteNode {
  name: string;
  /** Set = a subsite (open it with this label); undefined = a list or library of the open site. */
  site?: string;
  /** What ticking it sends. */
  paths: string[];
  /** Items below it, subfolders and subsites included. */
  count: number;
  lastModified?: string;
}

/** Address of the site a list belongs to: "…/sites/x/Projects/Lists/Tasks" -> "…/sites/x/Projects". */
const webOf = (listUrl: string) => listUrl.replace(/\/+$/, '').replace(/(\/(Lists|_catalogs))?\/[^/]*$/i, '');

export function siteTree(
  lists: SiteListRow[],
  folders: Array<{ path: string; count?: number }>,
  resource: { id?: string; name?: string } = {},
) {
  const sites = new Map<string, Map<string, SiteListRow>>(); // label -> its lists by name
  for (const row of lists) {
    const path = row.folderPath || '';
    const at = path.endsWith('/lists') ? path.length - 6 : path.indexOf('/lists');
    const name = String(row.name || '').trim();
    if (at < 0 || !name) continue;
    const label = path.slice(0, at);
    if (!sites.has(label)) sites.set(label, new Map());
    sites.get(label)!.set(name, row);
  }
  const listed = new Set(sites.keys());

  // One pass over the folders: counts rolled up to every parent, and the lists only files tell about.
  const totals = new Map<string, number>();
  const seen = new Map<string, Set<string>>(); // label -> names of the lists its folders are in
  for (const { path, count = 0 } of folders) {
    if (!path || path.startsWith('/')) continue; // "/drives/…": raw Microsoft paths of old backups
    for (let i = path.length; i > 0; i = path.lastIndexOf('/', i - 1)) {
      const parent = path.slice(0, i);
      totals.set(parent, (totals.get(parent) ?? 0) + count);
    }
    let at = path.lastIndexOf('/lists/');
    while (at > 0 && !listed.has(path.slice(0, at))) at = path.lastIndexOf('/lists/', at - 1);
    if (at <= 0) at = path.indexOf('/lists/');
    if (at <= 0) continue;
    const label = path.slice(0, at);
    if (!seen.has(label)) seen.set(label, new Set());
    seen.get(label)!.add(path.slice(at + 7).split('/')[0]);
  }

  const main = mainLabel();
  // Files stored under a site or library no list row names (its lists were not read, it was renamed) still
  // show. The main site keeps showing exactly the lists of its rows, when it has any.
  for (const [label, names] of seen) {
    if (label === main && listed.has(label)) continue;
    const own = sites.get(label) ?? new Map<string, SiteListRow>();
    const slashed = [...own.keys()].filter(n => n.includes('/')); // the list "A/B" is not a list "A"
    for (const name of names) {
      if (!own.has(name) && !slashed.some(n => n.startsWith(name + '/'))) own.set(name, { id: '', name });
    }
    sites.set(label, own);
  }

  const parentOf = (label: string): string | null => {
    for (let i = label.lastIndexOf('/'); i > 0; i = label.lastIndexOf('/', i - 1)) {
      const parent = label.slice(0, i);
      if (parent !== main && sites.has(parent)) return parent;
    }
    return null;
  };
  const nameOf = (label: string) => label.slice((parentOf(label)?.length ?? -1) + 1);
  const children = new Map<string | null, string[]>();
  for (const label of sites.keys()) {
    if (label === main) continue;
    const parent = parentOf(label);
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent)!.push(label);
  }

  /** The label takes all of a subsite in one path, unless that path also holds another site's lists: the
   *  main site "HR/Payroll" under a subsite "HR", a subsite titled "lists" where its parent keeps its own. */
  function pathsOf(label: string): string[] {
    const shared = main?.startsWith(label + '/') || (label.endsWith('/lists') && sites.has(label.slice(0, -6)));
    return shared ? [`${label}/lists`, ...(children.get(label) ?? []).flatMap(pathsOf)] : [label];
  }

  /** Certain by the site id every list row carries. Without it (a group's site, first releases) the main
   *  site is the one whose lists have the shortest address: a subsite's is always below it. */
  function mainLabel(): string | null {
    const labels = [...sites.keys()];
    const rowsOf = (label: string) => [...sites.get(label)!.values()];
    const norm = (id: unknown) => String(id ?? '').replace(/,/g, '/').toLowerCase();
    const id = norm(resource.id);
    if (id.includes('/') && lists.some(l => l.metadata?.site_id)) {
      const own = labels.filter(l => rowsOf(l).some(r => norm(r.metadata?.site_id) === id));
      const named = (from: Iterable<string>) => [...from].find(l => l === resource.name);
      // None of its lists was read: then its name may still stand on its files, and on no other site's lists.
      return named(own) ?? own[0] ?? named([...seen.keys()].filter(l => !listed.has(l))) ?? null;
    }
    const depth = (label: string) => Math.min(...rowsOf(label)
      .map(r => (r.metadata?.web_url ? webOf(String(r.metadata.web_url)).length : Infinity)));
    return labels.reduce<string | null>((best, l) => (best === null || depth(l) < depth(best) ? l : best), null)
      ?? seen.keys().next().value ?? null;
  }

  const under = (path: string) => totals.get(path) ?? 0;
  const byName = (a: SiteNode, b: SiteNode) => a.name.localeCompare(b.name);
  /** Every function takes a subsite's label, or null for the main site. */
  const prefix = (site: string | null) => (site ?? main) === null ? '' : `${site ?? main}/lists`;
  return {
    main,
    under,
    prefix,
    listRow: (site: string | null, name: string) => sites.get(site ?? main ?? '')?.get(name),
    /** The subsites from the main site down to `site`, for the breadcrumb. */
    trail(site: string | null): Array<{ site: string; name: string }> {
      const out: Array<{ site: string; name: string }> = [];
      for (let s = site; s !== null; s = parentOf(s)) out.unshift({ site: s, name: nameOf(s) });
      return out;
    },
    /** One level of the page: the site's own subsites, then its lists and libraries. */
    nodes(site: string | null): SiteNode[] {
      const subsites = (children.get(site) ?? []).map((label): SiteNode => {
        const paths = pathsOf(label);
        return { name: nameOf(label), site: label, paths, count: paths.reduce((n, p) => n + under(p), 0) };
      });
      const own = [...(sites.get(site ?? main ?? '') ?? [])].map(([name, row]): SiteNode => {
        const path = `${prefix(site)}/${name}`;
        const md = row.metadata || {};
        return { name, paths: [path], count: under(path),
          lastModified: md.last_modified || md.raw?.lastModifiedDateTime || row.createdAt || undefined };
      });
      return [...subsites.sort(byName), ...own.sort(byName)];
    },
  };
}

/** The list rows themselves lie in "<label>/lists", so the path of a whole subsite takes them along. They are
 *  no items: a restore counts each one as failed. Their ids go with the request as exclusions. */
export function containerIds(lists: SiteListRow[], folderPaths: Iterable<string>): string[] {
  const paths = new Set(folderPaths);
  return lists.filter(l => isCovered(l.folderPath || '', paths)).map(l => l.id);
}
