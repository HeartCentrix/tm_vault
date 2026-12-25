import { LoadingState } from '../../components/PageControls';
import React, { useState, useMemo, useEffectEvent, useEffect, useRef } from 'react';
import { API } from '../../config/api';
import { RecoverySearch } from '../../hooks/useRecoverySearch';
import { useRequest } from '../../hooks/useRequest';
import { type SnapshotItemDetail, type SnapshotFolder, type SnapshotItem, SnapshotService } from '../../services/snapshot';
import { parseAsUtc, fmtLocalDate } from '../../utils/datetime';
import { folderChecks, isCovered } from '../../utils/folderSelection';
import { walkAllPages } from '../../utils/folderWalk';
import { matchesText } from '../../utils/recoverySearch';
import { siteTree, type SiteNode } from '../../utils/siteTree';
import { FolderIcon, odFileIcon } from './fileIcons';
import { NO_FOLDERS, inactiveFolder, inheritedHint, bytesToSize } from './shared';

// ==================== SharePoint Site Recovery view ====================
// SharePoint sites don't fit the five fixed tabs either. The left rail has
// two options — "Site content" (all files captured in the latest snapshot)
// and "Subsites" (live list from Graph). Middle panel swaps based on which
// is selected. Similar shape to OneDrive's My Drive / Recent pattern.
function SiteContentIcon() {
  return (
    <svg viewBox="0 0 15 15" fill="none" stroke="currentColor" xmlns="http://www.w3.org/2000/svg" aria-hidden>
      <path d="M3.5 8.5V1.5C3.5 0.947715 3.94772 0.5 4.5 0.5H7.5L9.5 2.5H13.5C14.0523 2.5 14.5 2.94772 14.5 3.5V8.5C14.5 9.05228 14.0523 9.5 13.5 9.5H4.5M3.5 8.5C3.5 9.05229 3.94772 9.5 4.5 9.5M3.5 8.5V5.5H1.5C0.947715 5.5 0.5 5.94772 0.5 6.5V13.5C0.5 14.0523 0.947715 14.5 1.5 14.5H10.5C11.0523 14.5 11.5 14.0523 11.5 13.5V9.5H4.5" />
    </svg>
  );
}

function SubsitesIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" xmlns="http://www.w3.org/2000/svg" aria-hidden>
      <path d="M3 12H21M12 8V12M6.5 12V16M17.5 12V16M10.1 8H13.9C14.4601 8 14.7401 8 14.954 7.89101C15.1422 7.79513 15.2951 7.64215 15.391 7.45399C15.5 7.24008 15.5 6.96005 15.5 6.4V4.6C15.5 4.03995 15.5 3.75992 15.391 3.54601C15.2951 3.35785 15.1422 3.20487 14.954 3.10899C14.7401 3 14.4601 3 13.9 3H10.1C9.53995 3 9.25992 3 9.04601 3.10899C8.85785 3.20487 8.70487 3.35785 8.60899 3.54601C8.5 3.75992 8.5 4.03995 8.5 4.6V6.4C8.5 6.96005 8.5 7.24008 8.60899 7.45399C8.70487 7.64215 8.85785 7.79513 9.04601 7.89101C9.25992 8 9.53995 8 10.1 8ZM15.6 21H19.4C19.9601 21 20.2401 21 20.454 20.891C20.6422 20.7951 20.7951 20.6422 20.891 20.454C21 20.2401 21 19.9601 21 19.4V17.6C21 17.0399 21 16.7599 20.891 16.546C20.7951 16.3578 20.6422 16.2049 20.454 16.109C20.2401 16 19.9601 16 19.4 16H15.6C15.0399 16 14.7599 16 14.546 16.109C14.3578 16.2049 14.2049 16.3578 14.109 16.546C14 16.7599 14 17.0399 14 17.6V19.4C14 19.9601 14 20.2401 14.109 20.454C14.2049 20.6422 14.3578 20.7951 14.546 20.891C14.7599 21 15.0399 21 15.6 21ZM4.6 21H8.4C8.96005 21 9.24008 21 9.45399 20.891C9.64215 20.7951 9.79513 20.6422 9.89101 20.454C10 20.2401 10 19.9601 10 19.4V17.6C10 17.0399 10 16.7599 9.89101 16.546C9.79513 16.3578 9.64215 16.2049 9.45399 16.109C9.24008 16 8.96005 16 8.4 16H4.6C4.03995 16 3.75992 16 3.54601 16.109C3.35785 16.2049 3.20487 16.3578 3.10899 16.546C3 16.7599 3 17.0399 3 17.6V19.4C3 19.9601 3 20.2401 3.10899 20.454C3.20487 20.6422 3.35785 20.7951 3.54601 20.891C3.75992 21 4.03995 21 4.6 21Z" />
    </svg>
  );
}

// SharePoint lists ship their list-item columns through SP REST's
// $expand=FieldValuesAsText. Rather than dump every field SP returns
// (AFI's default view shows 30+ columns, most of them plumbing), we
// curate an "essentials" set per list template below. Unknown
// templates fall back to dynamic derivation.
type CatalogColumn = { key: string; label: string; isUrl?: boolean };

// Normalized SharePoint list template name → columns the Recovery
// grid should surface. Keys match TEMPLATE_NUM_TO_NAME on the backend
// (workers/backup-worker/main.py) so a list row's metadata.template
// value indexes directly into this map.
const CATALOG_COLUMNS: Record<string, CatalogColumn[]> = {
  // ── Catalog / gallery lists ────────────────────────────────
  // Composed Looks (124) — each row is a theme. AFI view:
  // Title / Modified / Name / MasterPageUrl / ThemeUrl / ImageUrl / FontSchemeUrl.
  composedlooks: [
    { key: 'Title', label: 'Title' },
    { key: 'Modified', label: 'Modified' },
    { key: 'FileLeafRef', label: 'Name' },
    { key: 'MasterPageUrl', label: 'Master Page URL', isUrl: true },
    { key: 'ThemeUrl', label: 'Theme URL', isUrl: true },
    { key: 'ImageUrl', label: 'Image URL', isUrl: true },
    { key: 'FontSchemeUrl', label: 'Font Scheme URL', isUrl: true },
  ],
  // Master Page Gallery (116) — .master / .preview / display templates.
  masterpagecatalog: [
    { key: 'Title', label: 'Title' },
    { key: 'Modified', label: 'Modified' },
    { key: 'FileLeafRef', label: 'Name' },
    { key: 'MasterPageDescription', label: 'Description' },
  ],
  themecatalog: [
    { key: 'Title', label: 'Title' },
    { key: 'Modified', label: 'Modified' },
    { key: 'FileLeafRef', label: 'Name' },
  ],
  webpartcatalog: [
    { key: 'Title', label: 'Title' },
    { key: 'Modified', label: 'Modified' },
    { key: 'FileLeafRef', label: 'Name' },
    { key: 'Description', label: 'Description' },
  ],
  webtemplatecatalog: [
    { key: 'Title', label: 'Title' },
    { key: 'Modified', label: 'Modified' },
    { key: 'FileLeafRef', label: 'Name' },
  ],
  solutioncatalog: [
    { key: 'Title', label: 'Title' },
    { key: 'Modified', label: 'Modified' },
    { key: 'FileLeafRef', label: 'Name' },
    { key: 'SolutionVersion', label: 'Version' },
  ],
  appdatacatalog: [
    { key: 'Title', label: 'Title' },
    { key: 'Modified', label: 'Modified' },
    { key: 'FileLeafRef', label: 'Name' },
  ],
  appfilescatalog: [
    { key: 'Title', label: 'Title' },
    { key: 'Modified', label: 'Modified' },
    { key: 'FileLeafRef', label: 'Name' },
  ],

  // ── Standard lists ─────────────────────────────────────────
  // Tasks (107 / 171) — classic project tracking.
  tasks: [
    { key: 'Title', label: 'Title' },
    { key: 'AssignedTo', label: 'Assigned To' },
    { key: 'DueDate', label: 'Due Date' },
    { key: 'Status', label: 'Status' },
    { key: 'Priority', label: 'Priority' },
    { key: 'PercentComplete', label: '% Complete' },
  ],
  // Events / Calendar (106).
  events: [
    { key: 'Title', label: 'Title' },
    { key: 'EventDate', label: 'Start Time' },
    { key: 'EndDate', label: 'End Time' },
    { key: 'Location', label: 'Location' },
    { key: 'Category', label: 'Category' },
    { key: 'Description', label: 'Description' },
  ],
  announcements: [
    { key: 'Title', label: 'Title' },
    { key: 'Body', label: 'Body' },
    { key: 'Expires', label: 'Expires' },
    { key: 'Modified', label: 'Modified' },
  ],
  contacts: [
    { key: 'FullName', label: 'Name' },
    { key: 'EMail', label: 'Email' },
    { key: 'WorkPhone', label: 'Work Phone' },
    { key: 'Company', label: 'Company' },
    { key: 'JobTitle', label: 'Job Title' },
  ],
  links: [
    { key: 'URL', label: 'URL', isUrl: true },
    { key: 'Comments', label: 'Comments' },
    { key: 'Modified', label: 'Modified' },
  ],
  discussion: [
    { key: 'Title', label: 'Subject' },
    { key: 'Author', label: 'Author' },
    { key: 'Modified', label: 'Modified' },
  ],
  survey: [
    { key: 'Title', label: 'Title' },
    { key: 'Author', label: 'Author' },
    { key: 'Modified', label: 'Modified' },
  ],
  genericlist: [
    { key: 'Title', label: 'Title' },
    { key: 'Modified', label: 'Modified' },
    { key: 'Author', label: 'Created By' },
    { key: 'Editor', label: 'Modified By' },
  ],
  documentlibrary: [
    { key: 'Title', label: 'Title' },
    { key: 'FileLeafRef', label: 'Name' },
    { key: 'Modified', label: 'Modified' },
    { key: 'Editor', label: 'Modified By' },
  ],
  picturelibrary: [
    { key: 'Title', label: 'Title' },
    { key: 'FileLeafRef', label: 'Name' },
    { key: 'Modified', label: 'Modified' },
    { key: 'ImageWidth', label: 'Width' },
    { key: 'ImageHeight', label: 'Height' },
  ],
  sitepages: [
    { key: 'Title', label: 'Title' },
    { key: 'FileLeafRef', label: 'Name' },
    { key: 'Modified', label: 'Modified' },
    { key: 'Editor', label: 'Modified By' },
  ],
  maintenancelog: [
    { key: 'Title', label: 'Title' },
    { key: 'FileLeafRef', label: 'Name' },
    { key: 'Modified', label: 'Modified' },
  ],
};

// SP Graph returns list template as either a name string OR a numeric
// ListTemplate id. Frontend-side map — matches TEMPLATE_NUM_TO_NAME on
// the backup worker so a snapshot produced under either normalization
// regime looks up the right column set.
const TEMPLATE_NUM_MAP: Record<string, string> = {
  '100': 'genericlist',
  '101': 'documentlibrary',
  '102': 'survey',
  '103': 'links',
  '104': 'announcements',
  '105': 'contacts',
  '106': 'events',
  '107': 'tasks',
  '108': 'discussion',
  '109': 'picturelibrary',
  '113': 'webpartcatalog',
  '114': 'webtemplatecatalog',
  '116': 'masterpagecatalog',
  '119': 'sitepages',
  '121': 'solutioncatalog',
  '123': 'themecatalog',
  '124': 'composedlooks',
  '125': 'appdatacatalog',
  '126': 'appfilescatalog',
  '171': 'tasks',
  '175': 'maintenancelog',
};

function normalizeTemplate(raw: unknown): string {
  const s = String(raw ?? '').trim().toLowerCase();
  return TEMPLATE_NUM_MAP[s] ?? s;
}

// Truly opaque plumbing fields SP REST returns for every row — IDs,
// click-to-edit shims, sort keys. AFI's list view still surfaces many
// `_`-prefixed and `_x0020_`-encoded fields (_Level, _ColorTag,
// HTML_x0020_File_x0020_Type, …) so we DON'T blanket-exclude those.
// FileRef / FileDirRef / EncodedAbsUrl are useful URL columns — kept in.
const SP_INTERNAL_FIELDS = new Set<string>([
  'ID', 'GUID', 'UniqueId', 'InstanceID', 'WorkflowInstanceID',
  'ContentTypeId', 'ScopeId', 'OriginatorId', 'ComplianceAssetId',
  'MetaInfo', 'Order', 'DocIcon', 'Edit', 'IconOverlay', 'PermMask',
  'SelectTitle', 'SelectFilename',
  'LinkFilename', 'LinkFilename2', 'LinkFilenameNoMenu',
  'LinkTitle', 'LinkTitleNoMenu',
  'FileSizeDisplay', 'SortBehavior', 'BaseName',
  'Attachments',
  'AppAuthor', 'AppEditor', 'AccessPolicy',
  'ParentVersionString', 'ParentLeafName', 'ProgId',
  'AverageRating', 'RatingCount', 'NoExecute',
  'WorkflowVersion', 'owshiddenversion',
  'SMTotalFileCount', 'SMTotalSize', 'SMLastModifiedDate', 'SMTotalFileStreamSize',
  'ItemChildCount', 'FolderChildCount',
]);

function isSpInternalField(key: string): boolean {
  if (!key) return true;
  if (key.startsWith('ows_')) return true;           // legacy OWS fields
  if (SP_INTERNAL_FIELDS.has(key)) return true;
  return false;
}

function humanizeSpFieldName(key: string): string {
  if (key === 'FileLeafRef') return 'Name';
  if (key === 'Modified') return 'Modified';
  if (key === 'Created') return 'Created';
  if (key === 'Author') return 'Created By';
  if (key === 'Editor') return 'Modified By';
  // Strip Microsoft's _x0020_ space-encoding, then camelCase → words.
  const decoded = key.replace(/_x([0-9a-fA-F]{4})_/g, (_m, hex) =>
    String.fromCharCode(parseInt(hex, 16))
  );
  const spaced = decoded.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
  return spaced
    .replace(/\bUrl\b/g, 'URL')
    .replace(/\bUri\b/g, 'URI')
    .replace(/\bId\b/g, 'ID');
}

// Pull the column definition for a grid view from the rows' metadata.columns.
// Returns null when no row has any user-visible column data, which tells the
// caller to fall back to the file-centric Owner / Modified / Size grid.
function deriveDynamicColumns(rows: SnapshotItemDetail[]): CatalogColumn[] | null {
  const keys = new Set<string>();
  for (const it of rows) {
    const cols = (it?.metadata || {}).columns;
    if (cols && typeof cols === 'object') {
      for (const k of Object.keys(cols)) {
        if (!isSpInternalField(k)) keys.add(k);
      }
    }
  }
  if (keys.size === 0) return null;
  // Preferred order: Title → Modified → Name, then everything else
  // alphabetically. Keeps the "key identity" columns on the left.
  const preferred = ['Title', 'Modified', 'FileLeafRef'];
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const k of preferred) {
    if (keys.has(k)) { ordered.push(k); seen.add(k); }
  }
  for (const k of Array.from(keys).sort()) {
    if (!seen.has(k)) ordered.push(k);
  }
  return ordered.map(key => ({
    key,
    label: humanizeSpFieldName(key),
    isUrl: /Url$|URL$/.test(key),
  }));
}

/** Path-based folder selection a view reports to the Recovery page (see folderSelection). */
export interface SiteSelection {
  ticked: Set<string>;
  checkFolder: ReturnType<typeof folderChecks>;
  onTick: (path: string) => void;
  /** Rows the view has loaded: lets ticked folders show them ticked and turns an untick into an exclusion. */
  onRows: (rows: Array<{ id: string; folderPath?: string | null }>) => void;
  /** Every folder with its own (non-rolled-up) item count: the selection count. */
  onFolders: (folders: SnapshotFolder[]) => void;
}

// Rows per request in the SharePoint / group Files view. The view never holds a whole site: it lists
// folders with counts and pages through the open folder only.
const SP_PAGE = 200;
const NO_ROWS: SnapshotItemDetail[] = [];

export function SharePointView({
  resourceId, siteId, siteName, snapshots, selectedItems, onToggleItem, onSelectAll, siteSelection,
}: {
  resourceId: string;
  /** Microsoft's id and the title of the backed-up site: tell it from its subsites. */
  siteId?: string;
  siteName?: string;
  snapshots: SnapshotItem[];
  selectedItems: Set<string>;
  onToggleItem: (id: string) => void;
  onSelectAll: (ids: string[], checked: boolean) => void;
  siteSelection?: SiteSelection;
}) {
  const query = React.useContext(RecoverySearch);
  const [view, setView] = useState<'content' | 'subsites'>('content');

  // Latest COMPLETED snapshot for this site — holds the captured files.
  const latestSnapshot = useMemo(() => {
    return snapshots
      .filter(s => s.resourceId === resourceId && s.status === 'COMPLETED')
      .sort((a, b) => {
        const ta = parseAsUtc(a.createdAt)?.getTime() ?? 0;
        const tb = parseAsUtc(b.createdAt)?.getTime() ?? 0;
        return tb - ta;
      })[0] || null;
  }, [snapshots, resourceId]);

  // The site's libraries / lists (SHAREPOINT_LIST rows — a handful) and every folder with its item
  // count. Files are never loaded wholesale: `rows` is the open folder, one page at a time.
  const onFolders = siteSelection?.onFolders;
  const onRows = siteSelection?.onRows;
  const latestId = latestSnapshot?.id;
  const [pathSnapshot, setPathSnapshot] = useState(latestId);
  // The open subsite (null: the site itself), and the path inside its "{site_label}/lists/" — e.g.
  // ["Site Pages"] or ["Site Pages","Templates"]. Empty array shows its subsites and lists as folders.
  const [spSite, setSpSite] = useState<string | null>(null);
  const [spPath, setSpPath] = useState<string[]>([]);
  const openAt = (site: string | null, path: string[]) => { setSpSite(site); setSpPath(path); };
  if (pathSnapshot !== latestId) {
    setPathSnapshot(latestId);
    openAt(null, []);
  }
  const catalog = useRequest(useMemo(() => view !== 'content' || !latestId ? null :
    async (signal: AbortSignal) => {
      const [lists, folders] = await Promise.all([
        walkAllPages((page, size) => SnapshotService.listSnapshotFiles(latestId, page, size, undefined,
          { itemType: 'SHAREPOINT_LIST' }), SP_PAGE),
        walkAllPages(async (page, size) => {
          const r = await SnapshotService.getFolders(latestId, undefined, page, size);
          return { content: r.content, totalPages: r.hasMore ? page + 1 : page };
        }, 500),
      ]);
      if (!signal.aborted) onFolders?.(folders);
      return { lists, folders };
    }, [view, latestId, onFolders]));
  const lists = useMemo(() => catalog.data?.lists ?? [], [catalog.data]);
  const spFolders = useMemo(() => catalog.data?.folders ?? [], [catalog.data]);

  // SharePoint breadcrumb navigation (`spPath`) is local state and
  // bypasses the parent's selectedFolder-based clear. Drop the parent's
  // checked items whenever the user drills in/out so selections from one
  // list/folder don't survive into another.
  const clearPathSelection = useEffectEvent(() => onSelectAll([], false));
  useEffect(() => { clearPathSelection(); }, [spPath]);

  // The sites of the backup, and the "{site_label}/lists" prefix of the open one. folder_path is ABSOLUTE:
  // we strip that prefix for navigation.
  const tree = useMemo(() => siteTree(lists, spFolders, { id: siteId, name: siteName }), [lists, spFolders, siteId, siteName]);
  const spPrefix = tree.prefix(spSite);

  const currentListRow = spPath.length > 0 ? tree.listRow(spSite, spPath[0]) : null;
  const currentTemplate = normalizeTemplate((currentListRow?.metadata || {}).template);
  // Catalogs and curated lists (Tasks / Events / …) render FLAT: every row under the list, no folders.
  const listIsCatalog = spPath.length > 0
    && (Boolean(currentListRow?.metadata?.is_catalog) || Boolean(CATALOG_COLUMNS[currentTemplate]));
  const currentPrefix = spPrefix + (spPath.length ? '/' + spPath.join('/') : '');

  const firstPage = useMemo(() => view !== 'content' || !latestId || !spPath.length ? null :
    async (signal: AbortSignal) => {
      const data = await SnapshotService.listSnapshotFiles(latestId, 1, SP_PAGE, query,
        { folder: currentPrefix, recursive: listIsCatalog });
      if (!signal.aborted) onRows?.(data.content || []);
      return data;
    }, [view, latestId, currentPrefix, listIsCatalog, spPath.length, onRows, query]);
  const rows = useRequest(firstPage);
  const [extra, setExtra] = useState<{
    request: typeof firstPage; page: number; items: SnapshotItemDetail[]; loading: boolean; error?: string;
  }>({ request: firstPage, page: 1, items: [], loading: false });
  if (extra.request !== firstPage) {
    setExtra({ request: firstPage, page: 1, items: [], loading: false });
  }
  const items = useMemo(() => [...(rows.data?.content ?? []), ...extra.items], [rows.data, extra.items]);
  const rowsTotal = rows.data?.totalElements ?? items.length;
  const itemsLoading = catalog.loading || rows.loading;
  const itemsError = catalog.error || rows.error || extra.error;
  const moreLoading = extra.loading;
  const rowsRequest = useRef(0);
  useEffect(() => () => { rowsRequest.current += 1; }, [firstPage]);

  const loadMore = () => {
    if (!latestId || moreLoading || !rows.data) return;
    setExtra({ ...extra, loading: true });
    const request = ++rowsRequest.current;
    SnapshotService.listSnapshotFiles(latestId, extra.page + 1, SP_PAGE, query,
      { folder: currentPrefix, recursive: listIsCatalog })
      .then(data => {
        if (request !== rowsRequest.current) return;
        setExtra({ request: firstPage, items: [...extra.items, ...(data.content || [])], page: extra.page + 1, loading: false });
        onRows?.(data.content || []);
      })
      .catch(err => {
        if (request === rowsRequest.current) setExtra({ ...extra, loading: false, error: err.message || 'Failed to load files' });
      });
  };

  // What shows at the current level: at the root of a site its subsites and libraries/lists are folder rows
  // (a list with its Modified date); inside a list, the subfolders come from the folder counts.
  const displayRows = spPath.length === 0 ? NO_ROWS : items;
  const displayFolders = useMemo((): SiteNode[] => {
    if (spPath.length === 0) return tree.nodes(spSite).filter(node => matchesText(query, node.name));
    if (listIsCatalog) return [];
    const subs = new Set<string>();
    for (const f of spFolders) {
      if (!f.path.startsWith(currentPrefix + '/')) continue;
      const seg = f.path.slice(currentPrefix.length + 1).split('/')[0];
      if (seg && matchesText(query, seg)) subs.add(seg);
    }
    return Array.from(subs).sort((a, b) => a.localeCompare(b))
      .map(name => ({ name, paths: [`${currentPrefix}/${name}`], count: tree.under(`${currentPrefix}/${name}`) }));
  }, [tree, spFolders, spSite, spPath, currentPrefix, listIsCatalog, query]);
  const subsiteCount = displayFolders.filter(f => f.site).length;
  const folderCountHere = displayFolders.length - subsiteCount;

  // Subsites = live Graph lookup. Doesn't depend on snapshots.
  const { data: siteData, loading: subsitesLoading, error: subsitesError } = useRequest(
    useMemo(() => view === 'subsites' ? () => SnapshotService.listSharePointSubsites(resourceId) : null,
      [view, resourceId]));
  const subsites = (siteData?.subsites ?? []).filter(sub => matchesText(query, sub.displayName, sub.webUrl));

  // Header box = the open level as a whole: inside a folder it ticks that folder's path (all of it, every
  // page and subfolder); at the root it ticks every library and subsite. Never just the loaded rows.
  const ticked = siteSelection?.ticked ?? NO_FOLDERS;
  const levelPaths = spPath.length === 0 ? displayFolders.flatMap(f => f.paths) : [currentPrefix];
  const filesOnly = !!query && spPath.length > 0;
  const allChecked = filesOnly ? displayRows.length > 0 && displayRows.every(row => selectedItems.has(row.id))
    : levelPaths.length > 0 && levelPaths.every(path => isCovered(path, ticked));
  const tickPaths = (paths: string[], checked: boolean) => {
    for (const path of paths) if (isCovered(path, ticked) !== checked) siteSelection?.onTick(path);
  };
  const toggleLevel = (checked: boolean) => {
    if (!siteSelection || (query && spPath.length)) { onSelectAll(displayRows.map(i => i.id), checked); return; }
    tickPaths(levelPaths, checked);
  };
  const levelCount = filesOnly ? displayRows.length : spPath.length === 0 ? displayFolders.reduce((n, f) => n + f.count, 0) : tree.under(currentPrefix) || rowsTotal;

  // Pick the column grid for the current folder:
  //   1. If the current list's template has a curated CATALOG_COLUMNS
  //      entry (Composed Looks / Tasks / Events / Master Page Gallery …),
  //      use it — only the essentials the user asked for.
  //   2. Else, if any row has FieldValuesAsText columns we haven't seen
  //      a template for, derive columns dynamically as a best-effort.
  //   3. Else, null → render the default file grid (Owner/Modified/Size).
  const catalogColumns = useMemo(() => {
    const curated = CATALOG_COLUMNS[currentTemplate];
    if (curated) return curated;
    return deriveDynamicColumns(displayRows);
  }, [currentTemplate, displayRows]);
  const isCatalogView = Boolean(catalogColumns);

  // Every list row stores a server-relative URL (e.g. /_catalogs/design/1_.000).
  // Prepending the site's hostname produces the live SharePoint URL the
  // user can open in a new tab. Hostname is derived from the list's
  // webUrl (set at backup-time from Graph's SP list.webUrl field).
  const siteOrigin = useMemo(() => {
    const webUrlOf = (it: SnapshotItemDetail | undefined) => it?.metadata?.web_url as string | undefined;
    // The open list's webUrl, else any list's — they all share the host.
    const webUrl = currentListRow?.metadata?.web_url ?? webUrlOf(lists.find(it => webUrlOf(it)));
    if (!webUrl) return '';
    try { return new URL(webUrl).origin; } catch { return ''; }
  }, [lists, currentListRow]);

  // Turn a possibly-server-relative value into a full URL. Returns null
  // when we can't build one (no hostname, empty value, not a URL shape).
  const buildLiveUrl = (v: unknown): string | null => {
    if (typeof v !== 'string' || !v) return null;
    if (v.startsWith('http://') || v.startsWith('https://')) return v;
    if (v.startsWith('/') && siteOrigin) return siteOrigin + v;
    return null;
  };

  return (
    <>
      <div className="panel-left od-panel-left">
        <div className="od-left">
          <button
            className={`od-left-section ${view === 'content' ? 'active' : ''}`}
            onClick={() => setView('content')}
          >
            <span className="od-left-icon od-left-icon-svg" aria-hidden><SiteContentIcon /></span>
            <span className="od-left-label">Site content</span>
          </button>
          <button
            className={`od-left-section ${view === 'subsites' ? 'active' : ''}`}
            onClick={() => setView('subsites')}
          >
            <span className="od-left-icon od-left-icon-svg" aria-hidden><SubsitesIcon /></span>
            <span className="od-left-label">Subsites</span>
          </button>
        </div>
      </div>

      <div className="panel-middle od-panel-middle">
        {view === 'content' ? (
          <>
            <div className="od-main-header">
              <span className="od-breadcrumb">
                <button
                  className="od-breadcrumb-link"
                  onClick={() => openAt(null, [])}
                  disabled={spSite === null && spPath.length === 0}
                >Site content</button>
                {tree.trail(spSite).map(({ site, name }) => (
                  <span key={`site-${site}`}>
                    <span className="od-breadcrumb-sep"> / </span>
                    <button
                      className="od-breadcrumb-link"
                      onClick={() => openAt(site, [])}
                      disabled={site === spSite && spPath.length === 0}
                    >{name}</button>
                  </span>
                ))}
                {spPath.map((seg, i) => (
                  <span key={i}>
                    <span className="od-breadcrumb-sep"> / </span>
                    <button
                      className="od-breadcrumb-link"
                      onClick={() => setSpPath(spPath.slice(0, i + 1))}
                      disabled={i === spPath.length - 1}
                    >{seg}</button>
                  </span>
                ))}
              </span>
              <span className="od-count">
                {(displayFolders.length + rowsTotal) > 0
                  ? `${subsiteCount ? `${subsiteCount.toLocaleString()} subsite${subsiteCount === 1 ? '' : 's'}, ` : ''}${folderCountHere} folder${folderCountHere === 1 ? '' : 's'}, ${rowsTotal.toLocaleString()} item${rowsTotal === 1 ? '' : 's'}`
                  : ''}
              </span>
            </div>
            {!latestSnapshot ? (
              <div className="pbi-empty"><p>No completed backup for this site yet.</p></div>
            ) : itemsLoading ? (
              <LoadingState message="Loading files..." />
            ) : itemsError ? (
              <div className="pbi-empty"><p>{itemsError}</p></div>
            ) : (displayFolders.length + displayRows.length) === 0 ? (
              <div className="pbi-empty"><p>{query ? 'No matching items here.' : 'No items captured in this snapshot yet.'}</p></div>
            ) : (
              <div className="od-list">
                <div
                  className={`od-table ${isCatalogView ? 'od-table-catalog' : ''}`}
                  style={isCatalogView
                    ? ({ '--cat-cols': catalogColumns!.length } as React.CSSProperties)
                    : undefined}
                >
                  <div className="od-table-head">
                    <div className="od-th od-th-check">
                      <input
                        type="checkbox"
                        checked={allChecked}
                        disabled={levelCount === 0}
                        onChange={e => toggleLevel(e.target.checked)}
                        aria-label={filesOnly ? 'Select loaded matching files' : `Select all ${levelCount.toLocaleString()} items here, subfolders included`}
                        title={filesOnly ? 'Select loaded matching files' : `Select all ${levelCount.toLocaleString()} items here, subfolders included`}
                      />
                    </div>
                    <div className="od-th od-th-name">Name</div>
                    {isCatalogView ? (
                      catalogColumns!.map(col => (
                        <div key={col.key} className="od-th od-th-catalog">{col.label}</div>
                      ))
                    ) : (
                      <>
                        <div className="od-th od-th-owner">Owner</div>
                        <div className="od-th od-th-modified">Last modified</div>
                        <div className="od-th od-th-size">File size</div>
                      </>
                    )}
                  </div>
                  <div className="od-table-body">
                    {displayFolders.map(({ name: seg, site, paths, count: folderCount, lastModified }) => {
                      const lastMod = lastModified
                        ? fmtLocalDate(lastModified, { month: 'short', day: 'numeric', year: 'numeric' })
                        : '—';
                      // Folder select = its PATH (every item at or under it, server-expanded on
                      // restore / download); the count is the server's, rolled up.
                      const states = paths.map(path => siteSelection?.checkFolder(path) ?? inactiveFolder);
                      const checked = states.every(s => s.checked);
                      const partial = !checked && states.some(s => s.checked || s.partial);
                      const inherited = states.every(s => s.inherited);
                      return (
                      <div
                        key={site ? `site-${site}` : `folder-${seg}`}
                        className={`od-row od-row-folder ${checked ? 'selected' : ''}`}
                        onClick={() => (site ? openAt(site, []) : setSpPath([...spPath, seg]))}
                        style={{ cursor: 'pointer' }}
                      >
                        <div className="od-td od-td-check" onClick={e => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={checked}
                            ref={el => { if (el) el.indeterminate = partial; }}
                            disabled={inherited || folderCount === 0 || !siteSelection}
                            onChange={() => tickPaths(paths, !paths.every(path => isCovered(path, ticked)))}
                            title={inherited ? inheritedHint : folderCount === 0
                              ? `No selectable files in this ${site ? 'subsite' : 'folder'}`
                              : `Select all ${folderCount.toLocaleString()} items in this ${site ? 'subsite, its own subsites' : 'folder, subfolders'} included`}
                          />
                        </div>
                        <div className="od-td od-td-name" title={seg}>
                          <span className="od-row-icon" aria-hidden>{site ? <SubsitesIcon /> : FolderIcon}</span>
                          <span className="od-row-name">{seg}</span>
                          {site && <span className="od-row-tag">subsite</span>}
                        </div>
                        {isCatalogView ? (
                          catalogColumns!.map(col => (
                            <div key={col.key} className="od-td od-td-catalog">—</div>
                          ))
                        ) : (
                          <>
                            <div className="od-td od-td-owner">—</div>
                            <div className="od-td od-td-modified">{lastMod}</div>
                            <div className="od-td od-td-size">—</div>
                          </>
                        )}
                      </div>
                      );
                    })}
                    {displayRows.map((item) => {
                      const md = item.metadata || {};
                      const owner = md.created_by || md.modified_by || '—';
                      const modified = md.modified || md.created || item.createdAt;
                      const size = item.contentSize ?? md.file?.Length ?? 0;
                      const hasBlob = !!item.blobPath;
                      // Catalog column values live on extra_data.columns
                      // (FieldValuesAsText from SP REST $expand). Fall back
                      // to top-level extra_data so a partial / older
                      // snapshot still renders whatever it captured (e.g.
                      // `title`, `modified`) instead of going all-blank.
                      const cols = (md.columns || {}) as Record<string, unknown>;
                      // Live SP URL for this row — server-relative URL
                      // stored at backup time, prepended with the site's
                      // origin. Null when we don't have either.
                      const liveUrl = buildLiveUrl(md.server_relative_url)
                        ?? buildLiveUrl(cols['FileRef'])
                        ?? buildLiveUrl(cols['EncodedAbsUrl']);
                      const renderCatalogCell = (col: CatalogColumn) => {
                        let v: unknown = cols[col.key];
                        if (v == null || v === '') {
                          if (col.key === 'Title') v = md.title;
                          else if (col.key === 'Modified') v = modified;
                          else if (col.key === 'FileLeafRef') v = item.name;
                        }
                        if (v == null || v === '') return '—';
                        if (col.key === 'Modified' && v) {
                          const fmt = fmtLocalDate(typeof v === 'number' ? v : String(v), { month: 'short', day: 'numeric', year: 'numeric' });
                          return fmt || String(v);
                        }
                        // Treat anything shaped like a URL (http…, or a
                        // server-relative path that we can anchor against
                        // the site origin) as a clickable link. Covers
                        // Composed Looks' MasterPageUrl/ThemeUrl/etc AND
                        // raw FileRef-like columns in any list.
                        if (typeof v === 'string') {
                          const asLink = buildLiveUrl(v);
                          if (asLink) {
                            return <a href={asLink} target="_blank" rel="noopener noreferrer" title={asLink}>{v}</a>;
                          }
                        }
                        return String(v);
                      };
                      return (
                        <div
                          key={item.id}
                          className={`od-row od-row-file ${selectedItems.has(item.id) ? 'selected' : ''}`}
                          title={md.server_relative_url || ''}
                        >
                          <div className="od-td od-td-check" onClick={e => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={selectedItems.has(item.id)}
                              onChange={() => onToggleItem(item.id)}
                            />
                          </div>
                          <div className="od-td od-td-name" title={item.name}>
                            {hasBlob && latestSnapshot ? (
                              <a
                                className="od-row-link"
                                href={API.SNAPSHOTS.ITEM_CONTENT_DOWNLOAD(latestSnapshot.id, item.id)}
                                download={item.name || undefined}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={e => e.stopPropagation()}
                                title={`Download ${item.name}`}
                              >
                                <span className="od-row-icon" aria-hidden>{odFileIcon(item.name || '')}</span>
                                <span className="od-row-name">{item.name}</span>
                              </a>
                            ) : liveUrl ? (
                              // No captured blob — link to the live SP URL
                              // instead so the user can still open it.
                              <a
                                className="od-row-link"
                                href={liveUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={e => e.stopPropagation()}
                                title={`Open in SharePoint: ${liveUrl}`}
                              >
                                <span className="od-row-icon" aria-hidden>{odFileIcon(item.name || '')}</span>
                                <span className="od-row-name">{item.name}</span>
                              </a>
                            ) : (
                              <>
                                <span className="od-row-icon" aria-hidden>{odFileIcon(item.name || '')}</span>
                                <span className="od-row-name">{item.name}</span>
                                {!hasBlob && !isCatalogView && <span className="od-row-tag">metadata only</span>}
                              </>
                            )}
                          </div>
                          {isCatalogView ? (
                            catalogColumns!.map(col => (
                              <div key={col.key} className="od-td od-td-catalog" title={String(cols[col.key] ?? '')}>
                                {renderCatalogCell(col)}
                              </div>
                            ))
                          ) : (
                            <>
                              <div className="od-td od-td-owner">{owner}</div>
                              <div className="od-td od-td-modified">{modified ? fmtLocalDate(modified, { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}</div>
                              <div className="od-td od-td-size">{size ? bytesToSize(size) : '—'}</div>
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
                {displayRows.length < rowsTotal && (
                  <div className="od-load-more">
                    <button type="button" className="action-btn" onClick={loadMore} disabled={moreLoading}>
                      {moreLoading ? 'Loading…' : `Load more (${displayRows.length.toLocaleString()} of ${rowsTotal.toLocaleString()} shown)`}
                    </button>
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          <>
            <div className="od-main-header">
              <span className="od-breadcrumb">Subsites</span>
              <span className="od-count">{subsites.length ? `${subsites.length.toLocaleString()} subsites` : ''}</span>
            </div>
            {subsitesLoading ? (
              <LoadingState message="Loading subsites..." />
            ) : subsitesError ? (
              <div className="pbi-empty"><p>{subsitesError}</p></div>
            ) : subsites.length === 0 ? (
              <div className="pbi-empty"><p>{query ? 'No matching subsites.' : 'No subsites under this site.'}</p></div>
            ) : (
              <div className="od-list">
                <div className="od-table">
                  <div className="od-table-head sp-subsite-head">
                    <div className="od-th od-th-name">Name</div>
                    <div className="od-th">URL</div>
                    <div className="od-th od-th-modified">Last modified</div>
                  </div>
                  <div className="od-table-body">
                    {subsites.map((sub) => (
                      <div key={sub.id} className="od-row od-row-file sp-subsite-row">
                        <div className="od-td od-td-name" title={sub.displayName}>
                          <span className="od-row-icon" aria-hidden><SubsitesIcon /></span>
                          <span className="od-row-name">{sub.displayName}</span>
                        </div>
                        <div className="od-td" title={sub.webUrl}>
                          {sub.webUrl ? (
                            <a href={sub.webUrl} target="_blank" rel="noopener noreferrer" className="od-row-link">{sub.webUrl}</a>
                          ) : '—'}
                        </div>
                        <div className="od-td od-td-modified">
                          {sub.lastModifiedDateTime ? fmtLocalDate(sub.lastModifiedDateTime, { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}
