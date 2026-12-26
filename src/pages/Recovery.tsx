import RestoreHistory from '../components/RestoreHistory';
import { LoadingState } from '../components/PageControls';
import React, { useState, useRef, useCallback, useEffectEvent, useEffect, useMemo } from 'react';
import { useParams, useSearchParams, useNavigate } from 'react-router-dom';
import AzureDbRecoverModal from '../components/AzureDbRecoverModal';
import AzurePgRecoverModal from '../components/AzurePgRecoverModal';
import AzureVmView, { type AzureVmViewHandle } from '../components/AzureVmView';
import BackupSizeSummary from '../components/BackupSizeSummary';
import { DownloadModal } from '../components/DownloadModal';
import { FolderGlyph } from '../components/FolderGlyph';
import RecoveryToolbar from '../components/RecoveryToolbar';
import { RestoreModal } from '../components/RestoreModal';
import { API } from '../config/api';
import { useArchiveUpdates } from '../hooks/useArchiveUpdates';
import { usePowerBiPoint, canRestoreArtifact } from '../hooks/usePowerBiPoint';
import { useRecoverySearch, RecoverySearch } from '../hooks/useRecoverySearch';
import { useRequest } from '../hooks/useRequest';
import { type RecoveryItem } from '../services/recovery';
import {
  type SnapshotFolder,
  type ContentTab,
  CONTENT_TABS,
  type ResourceWithBackups,
  SnapshotService,
  type CalendarSelectionScope,
  CONTENT_TAB_LABELS,
} from '../services/snapshot';
import { archiveState } from '../utils/archiveItem';
import { initialChatSelection } from '../utils/chatSelection';
import { parseAsUtc, fmtLocalDate, fmtLocalTime } from '../utils/datetime';
import { folderLabel } from '../utils/display';
import { withParentFolders, folderScope, folderChecks, isCovered, toggleFolderRoot } from '../utils/folderSelection';
import { selectLoadedRows, pageCoverage } from '../utils/pageSelection';
import { pointTimeline, actionPoint } from '../utils/recoveryPoint';
import { matchesText } from '../utils/recoverySearch';
import { type PendingFolder, selectionLabel } from '../utils/selectionLabel';
import { isTaskKind, taskSelection, type TaskRow } from '../utils/taskTree';
import { toggleSelection } from '../utils/toggleSelection';
import { AzureDbView } from './recovery/azureDatabase';
import { CalendarMonthView } from './recovery/calendar';
import { EntraDirectoryView } from './recovery/entra';
import { type GroupTab, GroupTeamsView } from './recovery/groups';
import { type OneDriveSort, OneDriveLeftPanel, OneDriveTable } from './recovery/oneDrive';
import { PowerBiFilesView } from './recovery/powerBi';
import { ChatItemRow, EmailItemRow, ContactItemRow, ItemPreview } from './recovery/previews';
import { type ContentType, NO_FOLDERS, folderCheckbox, inactiveFolder, getInitials } from './recovery/shared';
import { type SiteSelection, SharePointView } from './recovery/sharePoint';
import { TasksView } from './recovery/taskViews';
import './Recovery.css';

// Preserve the existing named preview API for standalone consumers.
export {
  EmailPreview,
  ChatPreview,
  ContactPreview,
  CalendarPreview,
  OneNotePagePreview,
  PlannerTaskPreview,
  PlannerBucketPreview,
  TodoTaskPreview,
  PowerAppPreview,
  PowerFlowPreview,
  PowerDlpPreview,
  FilePreview,
  EntraUserProfilePreview,
  EntraManagerPreview,
  EntraDirectReportPreview,
  EntraGroupMembershipPreview,
  EntraUserRelationshipPreview,
  JsonPreview,
  ChatItemRow,
  ItemPreview,
} from './recovery/previews';

// These views load their own rows and folders. Never send their search to the default mail tab.
const DEDICATED_RECOVERY_VIEWS = new Set([
  'sharepoint_site', 'power_bi', 'entra_directory', 'azure_vm', 'azure_sql',
  'azure_postgresql', 'azure_postgresql_single', 'm365_group', 'teams_channel', 'entra_group',
  'planner', 'todo',
]);

// Resource-kind enum → human label. Drives the resource rows' kind pill
// AND the "Filter" dropdown above the resource list.
//
// 2026-08-11 (QA TMV-025): that dropdown rendered `entra_group` and
// `entra_user` verbatim next to friendly labels ("Room", "Shared
// mailbox", "SharePoint") because those two kinds had no map entry and
// the old fallback returned the enum unchanged. Every kind this tenant
// actually emits is mapped below, and anything still unmapped now falls
// through to a title-cased rendering ("teams_chat" → "Teams Chat")
// instead of leaking snake_case into the UI.
function getKindLabel(kind: string): string {
  const labels: Record<string, string> = {
    office_user: 'User',
    entra_user: 'User',
    mailbox: 'Mailbox',
    shared_mailbox: 'Shared mailbox',
    room_mailbox: 'Room',
    onedrive: 'OneDrive',
    sharepoint_site: 'SharePoint',
    teams_channel: 'Teams channel',
    teams_chat: 'Teams chat',
    entra_group: 'Group',
    m365_group: 'Microsoft 365 group',
    entra_directory: 'Azure Active Directory',
    power_bi: 'Power BI workspace',
    azure_vm: 'Azure VM',
    azure_sql: 'Azure SQL',
    azure_postgresql: 'Azure PostgreSQL',
    azure_postgresql_single: 'Azure PostgreSQL (single server)',
    // Tier-2 content surfaces — normally collapsed into the parent
    // identity row, but a kind filter can still surface them.
    user_mail: 'Mail',
    user_onedrive: 'OneDrive',
    user_chats: 'Chats',
    user_contacts: 'Contacts',
    user_calendar: 'Calendar',
    todo: 'To Do',
  };
  if (labels[kind]) return labels[kind];
  if (!kind) return 'Unknown';
  return kind
    .replaceAll('_', ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

// ==================== Per-session SWR cache (perf) ====================
// Bounded insertion-order eviction so a long session browsing many
// accounts can't grow the caches unbounded. Entries are first-page-only
// payloads (≤500 folder rows / 50 items), so 150 keys stays small.
const SWR_CACHE_MAX = 150;

function swrCachePut<V>(map: Map<string, V>, key: string, value: V): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  if (map.size > SWR_CACHE_MAX) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

// ==================== Mailbox folder tree (Outlook-style) ====================
// System-folder display order (Inbox first, then Drafts/Sent/…); everything
// else sorts alphabetically. Applied per path segment so the ordering also
// keeps children directly under their parent.
const SYS_FOLDER_RANK: Record<string, number> = {
  inbox: 0, drafts: 1, 'sent items': 2, sent: 2,
  'deleted items': 3, deleted: 3, trash: 3,
  'junk email': 4, junk: 4, spam: 4,
  archive: 5, outbox: 6, 'conversation history': 7, notes: 8,
};

// A comparable key that (a) keeps children right under their parent — the
// parent's key is a prefix of the child's, and a prefix sorts first — and
// (b) orders system folders before custom ones at each level.
function folderSortKey(path: string): string {
  return path
    .split('/')
    .filter(Boolean)
    .map((seg) => `${SYS_FOLDER_RANK[seg.toLowerCase()] ?? 9} ${seg.toLowerCase()}`)
    .join('');
}

type FolderRow = { folder: SnapshotFolder; depth: number; hasChildren: boolean };

// Flatten the flat server folder list into an ordered, hierarchy-aware render
// list: sorted parent-before-child, indented by depth, with descendants of a
// collapsed folder omitted (collapse is ignored while searching so every match
// stays visible). All rows carry the real path so the existing checkbox /
// navigate handlers are unchanged.
function buildFolderRows(
  folders: SnapshotFolder[],
  collapsed: Set<string>,
  searching: boolean,
): FolderRow[] {
  // Folders holding no mail of their own are not in the server list: show them as parents.
  folders = withParentFolders(folders);
  const paths = folders.map((f) => f.path);
  const hasChildren = (p: string) => paths.some((x) => x !== p && x.startsWith(p + '/'));
  const sorted = [...folders].sort((a, b) => {
    const ka = folderSortKey(a.path), kb = folderSortKey(b.path);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
  const rows: FolderRow[] = [];
  for (const f of sorted) {
    const parts = f.path.split('/');
    let hidden = false;
    if (!searching) {
      for (let i = parts.length - 1; i > 1; i--) {
        if (collapsed.has(parts.slice(0, i).join('/'))) { hidden = true; break; }
      }
    }
    if (!hidden) {
      rows.push({ folder: f, depth: parts.filter(Boolean).length - 1, hasChildren: hasChildren(f.path) });
    }
  }
  return rows;
}

export default function Recovery() {
  const { tenantId } = useParams<{ tenantId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  
  // Five fixed tabs — no runtime discovery. Default to first tab (mail).
  const contentTypes: ContentTab[] = CONTENT_TABS;
  // Initial state reads from the URL so a deep-link (copy-paste of a URL
  // with ?tab=onedrive&folder=/Documents) lands on the exact same view.
  const [activeContentType, setActiveContentType] = useState<ContentType>(() => {
    const t = searchParams.get('tab');
    return (t && (CONTENT_TABS as string[]).includes(t)) ? (t as ContentType) : 'mail';
  });

  // Resource selection
  // Resource list is paged + searched server-side (TM has ~37k resources).
  // resourcesReq = the page/query we want; resourcesDone = the last request
  // that settled. They differ while a fetch is in flight.
  const [resources, setResources] = useState<ResourceWithBackups[]>([]);
  const [resourcesReq, setResourcesReq] = useState({ page: 1, q: '' });
  const [resourcesDone, setResourcesDone] = useState<typeof resourcesReq | null>(null);
  const [resourcesQuery, setResourcesQuery] = useState(''); // query the shown rows belong to
  const [resourcesNextPage, setResourcesNextPage] = useState<number | null>(null);
  const [resourcesError, setResourcesError] = useState(false);
  const resourcesLoading = resourcesDone === null; // first page not settled yet
  const resourcesFetching = resourcesDone !== resourcesReq;
  const resourceListRef = useRef<HTMLDivElement>(null);
  const resourceSentinelRef = useRef<HTMLDivElement>(null);
  const deepLinkResourceIdRef = useRef(searchParams.get('resourceId'));
  const autoSelectedRef = useRef(false);
  const resourcesReqRef = useRef(resourcesReq); // latest request, for the deep-link stale guard
  const loadMoreClickedRef = useRef(false);
  // Deep-linked resource fetched by id (outside page 1): listed first so it
  // isn't sorted off screen. Cleared when page 1 is reloaded.
  const [pinnedResourceId, setPinnedResourceId] = useState<string | null>(null);
  const [resourceSearch, setResourceSearch] = useState('');
  const [kindFilter, setKindFilter] = useState('');
  const [showKindFilter, setShowKindFilter] = useState(false);
  const [selectedResource, setSelectedResource] = useState<ResourceWithBackups | null>(null);
  // Identity grouping: a single M365 Group or user often owns several resource surfaces
  // (Teams channel + SharePoint site + Entra group + Power BI, all sharing the same
  // name/email). Group by email-or-name so the left panel shows ONE row per identity
  // and expand inline to see its surfaces. Users with a single surface render flat.
  const [expandedIdentities, setExpandedIdentities] = useState<Set<string>>(new Set());

  const [snapshotRetry, setSnapshotRetry] = useState(0);

  // Active tab inside GroupTeamsView (M365 Groups / Entra Groups /
  // Teams Channels). Lifted into the parent so the Download / Recover
  // modals can route by tab: Site → file-family UX, Channels → chat
  // UX, Mail → mailbox UX. Legacy resources that don't use this view
  // ignore the state entirely.
  const [groupTeamsTab, setGroupTeamsTab] = useState<GroupTab>('site');

  // Folders (real from snapshot items)
  const [folders, setFolders] = useState<SnapshotFolder[]>([]);
  // Outlook-style folder tree: paths whose subtree is collapsed in the rail.
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set());
  const toggleFolderCollapse = useCallback((path: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path); else next.add(path);
      return next;
    });
  }, []);
  const [selectedFolder, setSelectedFolder] = useState<string>(() => {
    const f = searchParams.get('folder');
    if (f !== null) return f;
    // Mirror the URL-sync effect: OneDrive + My Drive defaults to root,
    // everything else defaults to "all folders".
    const t = searchParams.get('tab');
    const v = searchParams.get('view');
    const isOneDriveMyDrive = t === 'onedrive' && (v ?? 'my-drive') === 'my-drive';
    return isOneDriveMyDrive ? '/' : 'all';
  });
  const [selectedChatId, setSelectedChatId] = useState<string | null>(() => searchParams.get('chatId'));
  // The "Online Archive" folder (inside Mail/Contacts) is selected. Not
  // URL-synced — a transient sub-selection that reroutes the item fetch to the
  // archive child's snapshot. Reset whenever a tab or normal folder is picked.
  const [archiveSelected, setArchiveSelected] = useState(false);
  // Which archive folder is selected (full nested path e.g. "Archive/2024");
  // null = all archive items of this tab's kind. Drives the listArchive folder
  // filter so the retained archive folder hierarchy is browsable, not flat.
  const [archiveFolder, setArchiveFolder] = useState<string | null>(null);
  // Archive folders TICKED for export/recover (full nested paths). Kept
  // separate from `archiveFolder` (which is navigation only) so the user can
  // EITHER tick whole folders (folder-level PST) OR navigate into a folder and
  // tick individual items (item-level PST) — the two no longer collide.
  const [pendingFolder, setPendingFolder] = useState<{ archive: boolean; path: string } | null>(null);
  const [archiveFolderChecked, setArchiveFolderChecked] = useState<Set<string>>(new Set());
  const [foldersLoading, setFoldersLoading] = useState(false);
  const [folderLoadFailed, setFolderLoadFailed] = useState(false);
  const [folderRetry, setFolderRetry] = useState(0);
  // Appends reuse the exact snapshot, item type and page size of page one.
  const folderCursor = useRef<{
    snapId: string; itemType: string | undefined; size: number; page: number; busy: boolean;
  } | null>(null);
  const [foldersHasMore, setFoldersHasMore] = useState<boolean>(false);
  const [foldersLoadingMore, setFoldersLoadingMore] = useState<boolean>(false);
  const folderListRef = useRef<HTMLDivElement | null>(null);
  // Serialise folder-fetches so StrictMode's dev-mode double-effect and
  // rapid tab switches don't fire the same request twice.
  const foldersInflightRef = useRef<string>('');

  // OneDrive-only: switches the tab between "My Drive" (folder tree nav)
  // and "Recent" (flat list of files sorted by createdDateTime desc). Other
  // tabs ignore this state entirely.
  const [oneDriveView, setOneDriveView] = useState<'my-drive' | 'recent'>(() => {
    const v = searchParams.get('view');
    return v === 'recent' ? 'recent' : 'my-drive';
  });

  // OneDrive My Drive ordering. Only the two orders /onedrive actually
  // implements (see OneDriveSort). Recent overrides this with its own
  // fixed ordering below.
  const [oneDriveSort, setOneDriveSort] = useState<OneDriveSort>('name_asc');

  // How many files the OneDrive "Recent" view shows. Recent used to run
  // the same unbounded listing as My Drive with the folder filter
  // dropped, so it rendered all 8,295 files and "recent" meant nothing
  // (QA TMV-016). There is no server-side recency WINDOW — only an
  // ordering — so the window is enforced here: one page of the newest
  // rows, infinite scroll switched off, and the header says how many
  // are shown.
  const OD_RECENT_LIMIT = 100;

  // OneDrive-only: folder paths whose bulk-select is currently fetching ids
  // from the backend. Used to disable the folder-row checkbox in-flight so
  // rapid clicks don't fire multiple overlapping requests for the same
  // folder. Clears when the fetch resolves.

  // OneDrive-only: folder paths the user has visibly "checked". Needed for
  // checkbox UI state (the fetch is async, so we can't derive a folder's
  // selected state from selectedItems until ids come back). Also used by
  // the Download button to tell the user a selection is in-flight so they
  // don't click Download too early and hit "No items selected".
  const [oneDriveFolderSelected, setOneDriveFolderSelected] = useState<Set<string>>(new Set());

  // Mirror of oneDriveFolder* for non-OneDrive folder lists (mail /
  // contacts / calendar). Lets the user bulk-select every item under a
  // folder for Download / Recover. Kept separate from the OneDrive set
  // because the two fetch paths use different endpoints and their
  // selected state should not cross-contaminate when the user switches
  // content-type tabs.
  const [genericFolderSelected, setGenericFolderSelected] = useState<Set<string>>(new Set());

  // Items the user explicitly UN-ticked while a folder checkbox was
  // active. The backend resolver ORs itemIds with the folderPaths
  // expansion, so without an exclusion list a visibly-deselected item
  // inside a ticked folder was restored/exported anyway. Forwarded to
  // the modals as `excludedItemIds` (minus anything currently ticked)
  // and subtracted server-side by shared.folder_resolver.
  const [folderExcludedIds, setFolderExcludedIds] = useState<Set<string>>(new Set());
  // SharePoint site / group Files view: ticked folder paths and the site's folder counts.
  const [siteFolderSelected, setSiteFolderSelected] = useState<Set<string>>(new Set());
  const [siteFolders, setSiteFolders] = useState<SnapshotFolder[]>([]);

  // Merge current searchParams with a partial patch and push a new history
  // entry so the browser back/forward buttons walk back/forward through state
  // transitions (folder drill, tab switch, My Drive ↔ Recent) instead of
  // leaving the Recovery page. Keys set to null are removed.
  const patchSearchParams = useCallback((patch: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === '') next.delete(k);
      else next.set(k, v);
    }
    setSearchParams(next);
  }, [searchParams, setSearchParams]);

  // Browser back/forward updates searchParams; this effect syncs those
  // changes into local state so the UI reflects the restored URL. The
  // wrapped setters below push state → URL on user actions; this effect
  // closes the loop URL → state on history navigation.
  const applyNavigation = useEffectEvent((searchParams: URLSearchParams) => {
    const t = searchParams.get('tab');
    let currentTab = t && (CONTENT_TABS as string[]).includes(t) ? (t as ContentType) : activeContentType;
    // Shared + room mailboxes have no OneDrive — redirect deep-links to Mail.
    const kind = selectedResource?.kind;
    if (currentTab === 'onedrive' && (kind === 'shared_mailbox' || kind === 'room_mailbox')) {
      currentTab = 'mail';
    }
    if (currentTab && currentTab !== activeContentType) {
      setActiveContentType(currentTab);
      // Leaving a tab drops any archive-folder selection so the new tab's main
      // list never stays stuck on the previous tab's archive branch (covers
      // history back/forward too, not just the tab-button click handler).
      setArchiveSelected(false);
      setArchiveFolder(null);
      setArchiveFolderChecked(new Set());
    }
    const v = searchParams.get('view');
    const nextView = v === 'recent' ? 'recent' : 'my-drive';
    if (nextView !== oneDriveView) setOneDriveView(nextView);
    const f = searchParams.get('folder');
    // OneDrive + My Drive: a missing folder param means "root" (/). For
    // every other combination, a missing folder means "all folders" (no
    // filter). This keeps My Drive showing only files that live directly
    // at the drive root instead of every file across the whole drive.
    const isOneDriveMyDrive = currentTab === 'onedrive' && nextView === 'my-drive';
    const nextFolder = f !== null ? f : (isOneDriveMyDrive ? '/' : 'all');
    if (nextFolder !== selectedFolder) setSelectedFolder(nextFolder);
    const nextChatId = currentTab === 'chats' ? searchParams.get('chatId') : null;
    if (nextChatId !== selectedChatId) setSelectedChatId(nextChatId);
  });
  useEffect(() => { applyNavigation(searchParams); }, [searchParams]);

  // Recovery items - server-side paginated
  const [recoveryItems, setRecoveryItems] = useState<RecoveryItem[]>([]);
  // Infinite-scroll state: `hasMore` gates the scroll trigger; `loadingMore`
  // prevents duplicate append fetches while one is in flight. `requestKeyRef`
  // is bumped on every fresh load so late-arriving responses for a stale
  // filter/tab can be ignored. `itemListRef` is the scrolling container.
  const [hasMore, setHasMore] = useState(false);
  const [pagination, setPagination] = useState<{
    page: number; status: 'ready' | 'loading' | 'failed'; key: number;
  }>({ page: 1, status: 'ready', key: 0 });
  const loadingMore = pagination.status === 'loading';
  const requestNextPage = useCallback((after: number) => {
    // A scroll burst and the automatic chat fill can target the same page.
    setPagination(prev => prev.status === 'ready' && prev.page === after
      ? { ...prev, page: after + 1, status: 'loading' } : prev);
  }, []);
  const pageRetry = pagination.status === 'failed' && (
    <div className="item-list-loading-more" role="alert">
      Could not load more items.
      <button type="button" onClick={() => setPagination(prev =>
        prev.status === 'failed' ? { ...prev, status: 'loading' } : prev
      )}>Retry loading more</button>
    </div>
  );
  const requestKeyRef = useRef(0);
  // Separate from requestKeyRef so folder + items requests can invalidate
  // independently — a late folders response should never clobber when the
  // items request has already advanced to a new snapshot, and vice versa.
  const foldersKeyRef = useRef(0);
  const itemListRef = useRef<HTMLDivElement | null>(null);
  // Readiness key set by the folders effect when its fetch settles, using
  // the exact snapshot identity it fetched for ("<snapId>|<tab>"). The
  // items effect gates the CHATS tab on this instead of foldersLoading —
  // having foldersLoading in the items deps made that effect run once
  // (early-return while folders loaded) and AGAIN when loading flipped
  // false, firing the same /mail request twice per selection.
  const [foldersReadyKey, setFoldersReadyKey] = useState('');
  // Full view identity ("snapId|tab|folder|sort|search") of the last
  // items fetch this effect issued. The items effect re-runs on dep
  // changes that don't alter WHAT to fetch (foldersReadyKey flipping when
  // the left rail resolves after the items fetch already started) — if
  // the computed view key is unchanged, the run is skipped instead of
  // duplicating the request. Reset to '' by every gated/cleared path so
  // navigating away and back always refetches.
  const lastItemsViewKeyRef = useRef('');
  // Per-session SWR caches: revisiting Account A after browsing B renders
  // A's folders + first items page instantly from here, then a background
  // revalidate refreshes the entry. Keyed strictly by snapshotId, so a
  // new Gold batch (new snapshot ids) naturally misses and refetches.
  const [folderCache, setFolderCache] = useState(() => new Map<string, { folders: SnapshotFolder[]; hasMore: boolean }>());
  const itemsCacheRef = useRef<Map<string, { items: RecoveryItem[]; total: number; totalPages: number }>>(new Map());
  // Flips to the "<snapshotId>|<tab>" of the current chats view after the
  // initial auto-scroll-to-bottom has run. The top-edge pagination trigger
  // stays disarmed until this matches — otherwise a scroll event firing
  // during React's initial render (scrollTop=0 before rAF) would
  // incorrectly fetch a second page the user never asked for.
  const chatsAutoScrolledRef = useRef<string>('');
  const [itemsLoading, setItemsLoading] = useState(false);
  const [itemLoadError, setItemLoadError] = useState<string | null>(null);
  const [itemRetry, setItemRetry] = useState(0);
  const [itemCount, setItemCount] = useState(0);
  const [selectedItem, setSelectedItem] = useState<RecoveryItem | null>(null);
  const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set());
  // Whole-conversation selection is independent of its captured display name.
  const [threadChatId, setThreadChatId] = useState<string | null>(null);
  const threadPath = folders.find(folder => folder.chatId === threadChatId)?.path ?? null;

  // A conversation is exported by identity OR by explicit message IDs.
  // Never seed an explicit selection from whichever pages happened to load.
  function selectThread(id: string | null) {
    setThreadChatId(id);
    setSelectedItems(new Set());
  }

  const [restoreModalOpen, setRestoreModalOpen] = useState(false);



  // Search box -> server query, debounced; a new query restarts at page 1.
  useEffect(() => {
    const q = resourceSearch.trim();
    const t = setTimeout(() => setResourcesReq(r => (r.q === q ? r : { page: 1, q })), 300);
    return () => clearTimeout(t);
  }, [resourceSearch]);

  // Load resources with backups: page 1 replaces the list, later pages
  // append (deduped). The cleanup flag drops stale / out-of-order replies
  // (a newer query or page superseded this request). A failed later page
  // keeps the rows; a failed page 1 clears them (they belong to the old query).
  useEffect(() => {
    if (!tenantId) return;
    let stale = false;
    const req = resourcesReq;
    resourcesReqRef.current = req;
    if (req.page === 1 && resourceListRef.current) resourceListRef.current.scrollTop = 0;
    SnapshotService.listResourcesWithBackups(tenantId, req.page, 100, { q: req.q })
      .then((data) => {
        if (stale) return;
        const items = data.items || [];
        if (req.page === 1) setPinnedResourceId(null);
        setResources(prev => {
          if (req.page === 1) return items;
          const seen = new Set(prev.map(r => r.id));
          return [...prev, ...items.filter(r => !seen.has(r.id))];
        });
        setResourcesQuery(req.q);
        setResourcesNextPage(data.next_page_token ? Number(data.next_page_token) : null);
        setResourcesError(false);
        // Auto-select once (not on every page / search): the ?resourceId=
        // deep link, else the first resource.
        if (autoSelectedRef.current) return;
        autoSelectedRef.current = true;
        const wanted = deepLinkResourceIdRef.current;
        const found = wanted ? items.find(r => r.id === wanted) : items[0];
        if (found) { setSelectedResource(found); return; }
        if (!wanted) return;
        // Deep link outside the loaded page: fetch it and show it in the list.
        SnapshotService.listResourcesWithBackups(tenantId, 1, 1, { resourceId: wanted })
          .then((one) => {
            const r = one.items?.[0];
            if (!r) return;
            setSelectedResource(prev => prev ?? r);
            // Stale guard: only list it if the rows still belong to this query.
            if (resourcesReqRef.current.q !== req.q) return;
            setResources(prev => (prev.some(p => p.id === r.id) ? prev : [r, ...prev]));
            setPinnedResourceId(r.id);
          })
          .catch(console.error);
      })
      .catch((err) => {
        console.error(err);
        if (stale) return;
        setResourcesError(true);
        if (req.page === 1) { setResources([]); setResourcesNextPage(null); }
      })
      .finally(() => {
        if (!stale) setResourcesDone(req);
      });
    return () => { stale = true; };
  }, [tenantId, resourcesReq]);

  // Infinite scroll: load the next page when the sentinel at the end of the
  // list scrolls into view. Off while fetching or after an error (the
  // footer's Retry / Load more buttons take over). Also off while a kind
  // filter is set: it is client-side over loaded rows, so a rare kind keeps
  // the sentinel in view and would walk every (OFFSET) page.
  // ponytail: Load more only under a kind filter; add a server kind param if that hurts.
  useEffect(() => {
    const root = resourceListRef.current;
    const el = resourceSentinelRef.current;
    if (!root || !el || resourcesNextPage === null || resourcesFetching || resourcesError || kindFilter) return;
    const io = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setResourcesReq({ page: resourcesNextPage, q: resourcesQuery });
    }, { root, rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, [resourcesNextPage, resourcesFetching, resourcesError, resourcesQuery, kindFilter]);

  // Load more was the last page, so its button is gone: keep keyboard focus
  // in the list (last row) instead of letting it drop to <body>.
  useEffect(() => {
    if (resourcesFetching || !loadMoreClickedRef.current) return;
    loadMoreClickedRef.current = false;
    if (document.activeElement && document.activeElement !== document.body) return;
    const rows = resourceListRef.current?.querySelectorAll<HTMLElement>('.resource-list-item');
    rows?.[rows.length - 1]?.focus();
  }, [resourcesFetching]);

  // Keep the timeline and content resolver together. Changing resources
  // hides both results immediately, even while the previous call finishes.
  const resourceKey = selectedResource?.id;
  const loadTimeline = useMemo(() => {
    if (!resourceKey) return null;
    return async () => {
      const [list, content] = await Promise.all([
        SnapshotService.listByResource(resourceKey, 1, 200, true).catch(() => ({ content: [] })),
        SnapshotService.getContentSnapshots(resourceKey).catch(() => null),
      ]);
      return { snapshots: list.content || [], content };
    };
  }, [resourceKey]);
  const timeline = useRequest(loadTimeline, snapshotRetry);
  const snapshots = useMemo(() => timeline.data?.snapshots ?? [], [timeline.data]);
  const contentSnapshots = timeline.data?.content ?? null;
  const snapshotsLoading = timeline.loading;
  const resolverFailed = selectedResource?.kind === 'entra_user' && !snapshotsLoading && !contentSnapshots;
  const [pinnedPoints, setPinnedPoints] = useState<Record<string, string>>({});
  const [pinnedResource, setPinnedResource] = useState(resourceKey);
  if (pinnedResource !== resourceKey) {
    setPinnedResource(resourceKey);
    setPinnedPoints({});
  }

  // Resolver entry for the active tab (null on non-M365 kinds and on
  // tabs with nothing backed up yet).
  const activeContentEntry = (contentSnapshots
      && activeContentType
      && (CONTENT_TABS as string[]).includes(activeContentType as string))
    ? contentSnapshots.byContent[activeContentType as ContentTab]
    : null;

  // Direct mailboxes have their own timeline. Only a resolved user tab
  // can authoritatively say that no child backup exists. Preserve access
  // to the archive rail even when there is no primary mailbox.
  const missingTab = selectedResource?.kind === 'entra_user'
    && contentSnapshots?.resourceId === selectedResource.id
    && !activeContentEntry
    && !((activeContentType === 'mail' || activeContentType === 'contacts') && contentSnapshots.byContent.archive);

  const tabSnapshots = useMemo(() => missingTab || resolverFailed
    ? [] : pointTimeline(snapshots, activeContentEntry),
  [missingTab, resolverFailed, snapshots, activeContentEntry]);

  const newestPoint = useMemo(() => snapshots
    .filter(s => s.status?.toUpperCase() === 'COMPLETED')
    .sort((a, b) => (parseAsUtc(b.createdAt)?.getTime() ?? 0) - (parseAsUtc(a.createdAt)?.getTime() ?? 0))[0]?.id,
  [snapshots]);
  const pinned = pinnedPoints[activeContentType];
  const selectedSnapshotId = missingTab || resolverFailed ? '' :
    pinned && tabSnapshots.some(s => s.id === pinned && s.status?.toUpperCase() === 'COMPLETED')
      ? pinned : activeContentEntry?.snapshotId ?? newestPoint ?? '';

  const handleSelectVersion = useCallback((id: string) => {
    if (!tabSnapshots.some(s => s.id === id && s.status?.toUpperCase() === 'COMPLETED')) return;
    setPinnedPoints(prev => ({ ...prev, [activeContentType]: id }));
  }, [tabSnapshots, activeContentType]);

  const search = useRecoverySearch(JSON.stringify([
    tenantId, selectedResource?.id, activeContentType, archiveSelected, groupTeamsTab, searchParams.get('tab'),
  ]));
  const debouncedSearch = search.applied;
  const itemSearch = search.query;

  // The folder tree and chat readiness gate must agree even for older
  // versions. During a tab switch the previous selection can linger for
  // one render, so only prefer a point on the current tab's timeline.
  const directMailbox = ['mailbox', 'shared_mailbox', 'room_mailbox'].includes(selectedResource?.kind ?? '');
  const folderSnapshotId = (selectedSnapshotId && tabSnapshots.some(s => s.id === selectedSnapshotId)
    ? selectedSnapshotId : null)
    || contentSnapshots?.byContent[activeContentType as ContentTab]?.snapshotId
    || (directMailbox ? selectedSnapshotId : null);

  // Fresh load: any time the underlying filter (snapshot / tab / folder /
  // search) changes, reset to page 1, kill any in-flight older fetch via
  // requestKeyRef, and scroll the list back to the top so the user doesn't
  // land mid-page on the previous filter's scroll position.
  useEffect(() => {
    // The previous page's finally callback is ignored once its key expires.
    // Retire its progress indicator at the same time as the request.
    function startView() {
      setItemLoadError(null);
      setPagination({ page: 1, status: 'ready', key: requestKeyRef.current + 1 });
      chatsAutoScrolledRef.current = '';
      return ++requestKeyRef.current;
    }
    function clearItems(waiting: boolean) {
      startView();
      lastItemsViewKeyRef.current = '';
      setRecoveryItems([]);
      setItemCount(0);
      setHasMore(false);
      setItemsLoading(waiting);
    }

    if (missingTab || !selectedSnapshotId || !selectedResource || !activeContentType
        || DEDICATED_RECOVERY_VIEWS.has(selectedResource.kind)) {
      // Bump the request key so an in-flight fetch for the view being
      // torn down can't land later and repopulate the cleared list.
      clearItems(false);
      return;
    }

    // Calendar tab has its own dedicated fetch inside CalendarMonthView
    // (which calls /snapshots/{id}/calendar directly). Don't double-fetch
    // the same events through the generic /items endpoint — saves one
    // network round trip per calendar-tab open.
    if (activeContentType === 'calendar') {
      clearItems(false);
      return;
    }

    // The resolver payload still belongs to a previously-selected resource
    // (its refresh is in flight) — every snapshot id we could derive here
    // is stale, so don't fetch. The effect re-runs when the new resolver
    // lands (contentSnapshots is in the deps).
    if (contentSnapshots?.resourceId && contentSnapshots.resourceId !== selectedResource.id) {
      clearItems(true);
      return;
    }

    const isChats = activeContentType === 'chats';

    // Only CHATS waits for the folders fetch: its folders response
    // auto-selects the first chat into selectedFolder, so firing items
    // early would send an all-chats query then immediately refire against
    // the selected chat. Non-chats tabs fire immediately and let the
    // left-rail folder list populate in parallel — folders (~1s) must not
    // gate the dominant items fetch (~3.6s).
    function waitForChatFolders(): boolean {
      if (!isChats) return false;
      const foldersSnapId = folderSnapshotId;
      if (!foldersSnapId) {
        // No chats snapshot for this resource — same empty state as
        // having no snapshot selected. The folders effect won't fetch
        // (same null derivation), so readiness would never arrive.
        clearItems(false);
        return true;
      }
      if (foldersReadyKey !== `${foldersSnapId}|${activeContentType}`) {
        // Folders (and the first-chat auto-select) aren't ready for THIS
        // snapshot identity yet. Hold in a loading state — the folders
        // effect sets foldersReadyKey when it settles (batched with the
        // auto-selected chat), re-running us exactly once.
        clearItems(true);
        return true;
      }
      return false;
    }
    if (waitForChatFolders()) return;

    // OneDrive "Recent": drop the folder filter, order by
    // lastModifiedDateTime DESC, and take ONE bounded page — Recent is a
    // window onto the newest files, not a second copy of the whole
    // drive (QA TMV-016). "My Drive" honours the column sort, defaulting
    // to name_asc so folder listings read like a file explorer.
    function firstPageOptions() {
      const isOneDrive = activeContentType === 'onedrive';
      const oneDriveRecent = isOneDrive && oneDriveView === 'recent';
      const pageSize = oneDriveRecent ? OD_RECENT_LIMIT : 50;
      const effectiveFolder = oneDriveRecent || (isChats && selectedChatId) ? 'all' : selectedFolder;
      let sortParam = isOneDrive ? oneDriveSort : undefined;
      if (oneDriveRecent) sortParam = 'modified_desc';

      return { oneDriveRecent, pageSize, effectiveFolder, sortParam };
    }
    const { oneDriveRecent, pageSize, effectiveFolder, sortParam } = firstPageOptions();

    // Deps like foldersReadyKey (left rail resolving ~1s after this
    // effect already fired) and contentSnapshots re-run this effect
    // without changing WHAT to fetch. Snapshot content is immutable, so
    // an identical view key means the previous run's request (in flight
    // or landed) is already correct — re-running would only duplicate
    // it. This is the guard that keeps /mail at exactly ONE request per
    // selection.
    const archiveSnapshotId = archiveSelected ? contentSnapshots?.byContent?.archive?.snapshotId : undefined;
    const archiveKey = archiveSelected ? `archive:${archiveSnapshotId ?? ''}:${archiveFolder ?? ''}` : 'primary';
    const chatKey = isChats ? selectedChatId ?? '' : '';
    const viewKey = `${selectedSnapshotId}|${archiveKey}|${activeContentType}|${chatKey}|${effectiveFolder}|${sortParam ?? ''}|${itemSearch}`;
    if (lastItemsViewKeyRef.current === viewKey) return;
    lastItemsViewKeyRef.current = viewKey;

    const myKey = startView();

    // SWR: serve a revisit instantly from the per-session cache, then let
    // the fetch below revalidate in the background. Search results are
    // intentionally not cached (unbounded key space, rarely revisited).
    const cacheKey = `${selectedSnapshotId}|${archiveKey}|${activeContentType}|${chatKey}|${effectiveFolder}|${sortParam ?? ''}`;
    const cached = itemSearch ? undefined : itemsCacheRef.current.get(cacheKey);
    function showCachedItems() {
      if (cached) {
        setRecoveryItems(cached.items);
        setItemCount(cached.total);
        setHasMore(!oneDriveRecent && 1 < cached.totalPages);
        setItemsLoading(false);
        if (isChats) {
          // Mirror the fetch path's landing behavior: bottom-anchor the
          // conversation and re-arm the top-edge paginator.
          chatsAutoScrolledRef.current = '';
          requestAnimationFrame(() => {
            if (myKey !== requestKeyRef.current) return;
            const el = itemListRef.current;
            if (el) el.scrollTop = el.scrollHeight;
            chatsAutoScrolledRef.current = `${selectedSnapshotId}|${activeContentType}`;
            if (el && cached.totalPages > 1 &&
              el.scrollHeight <= el.clientHeight + 200) {
              requestNextPage(1);
            }
          });
        } else if (itemListRef.current) {
          itemListRef.current.scrollTop = 0;
        }
      } else {
        setHasMore(false);
        setItemsLoading(true);
        if (itemListRef.current) itemListRef.current.scrollTop = 0;
      }
    }
    showCachedItems();
    const firstPage = archiveSnapshotId
      ? SnapshotService.listArchive(archiveSnapshotId, activeContentType as ContentTab, 1, pageSize, itemSearch, archiveFolder ?? undefined)
      : SnapshotService.listItems(
          selectedSnapshotId, 1, pageSize,
          activeContentType as ContentTab, effectiveFolder, itemSearch, sortParam,
          isChats ? selectedChatId ?? undefined : undefined,
        );
    firstPage
      .then((data) => {
        // Chats: backend orders newest-first. We reverse each page so the
        // displayed list reads oldest-top → newest-bottom, matching
        // Teams/WhatsApp. Initial page is visually "the most recent
        // window of the conversation".
        const content = isChats ? [...data.content].reverse() : data.content;
        // Cache write happens BEFORE the staleness guard on purpose: the
        // payload is keyed by its own request identity, so even a slow
        // response for a since-abandoned view correctly warms the cache
        // for a future revisit — while the guard below still keeps it
        // from touching the CURRENT view's state.
        if (!itemSearch) {
          swrCachePut(itemsCacheRef.current, cacheKey, {
            items: content,
            total: data.totalElements,
            totalPages: data.totalPages || 1,
          });
        }
        if (myKey !== requestKeyRef.current) return;  // stale fetch — filter changed
        if (cached) {
          // Background revalidate after a cache hit. Only swap the list
          // if the user hasn't paginated past the cached first page (the
          // append/prepend effect replaces the array, so a reference
          // check detects it) — blindly setting page-1 content would
          // clobber rows the user scrolled in. Counts are page-count
          // properties of the whole filtered set and safe to refresh;
          // hasMore is left to the pagination effect. Skip the chats
          // re-scroll: the cache-hit path already bottom-anchored, and
          // yanking scroll mid-read would be worse than a no-op.
          setRecoveryItems(prev => (prev === cached.items ? content : prev));
          setItemCount(data.totalElements);
          return;
        }
        setRecoveryItems(content);
        setItemCount(data.totalElements);
        // Recent is deliberately a single bounded page — never arm the
        // infinite scroll there or it walks the whole drive again.
        setHasMore(!oneDriveRecent && 1 < (data.totalPages || 1));
        // For chats, auto-scroll to the bottom after render so the user
        // lands on the newest message. requestAnimationFrame waits for
        // the new children to be laid out. We mark the ref with the
        // current (snapshot|tab) identity so the top-edge paginator
        // knows the auto-scroll already ran — and won't mistake the
        // pre-autoscroll `scrollTop=0` for "user scrolled to top".
        if (isChats) {
          chatsAutoScrolledRef.current = '';  // disarm while re-loading
          requestAnimationFrame(() => {
            if (myKey !== requestKeyRef.current) return;
            const el = itemListRef.current;
            if (el) el.scrollTop = el.scrollHeight;
            chatsAutoScrolledRef.current = `${selectedSnapshotId}|${activeContentType}`;
            // If page-1 content is too short to overflow the viewport
            // (e.g. system-event rows got filtered, leaving <50 visible),
            // the user can never scroll-up to trigger page 2 — the list
            // isn't scrollable at all. Auto-bump to page 2 so older
            // messages keep loading until the viewport actually fills.
            if (el && (data.totalPages || 1) > 1 &&
                el.scrollHeight <= el.clientHeight + 200) {
              requestNextPage(1);
            }
          });
        }
      })
      .catch((error) => {
        if (myKey !== requestKeyRef.current) return;
        console.error('Failed to load items:', error);
        // A failed background revalidate keeps the cached view — the
        // user already has meaningful content on screen.
        if (!cached) {
          setRecoveryItems([]);
          setItemCount(0);
          setItemLoadError(isChats && error instanceof Error ? error.message : 'Could not load items for this recovery point.');
          // Release the idempotency claim so the next effect run can
          // retry this view. Without this, a transient network/500 left
          // the panel empty with NO auto-retry until the user changed
          // folder/tab/search (the view-key guard suppressed every
          // re-run). No duplicate risk: this request already failed, so
          // the retry is the only request in flight for this view. The
          // staleness check above keeps an abandoned request's failure
          // from clearing the claim of the view that superseded it.
          lastItemsViewKeyRef.current = '';
        }
      })
      .finally(() => {
        if (myKey === requestKeyRef.current) setItemsLoading(false);
      });
    // foldersLoading is deliberately NOT a dep: it caused a second
    // identical items fetch when it flipped false. foldersReadyKey (set
    // once per folder identity) replaced it for the chats gate.
  }, [folderSnapshotId, requestNextPage, missingTab, itemRetry, selectedSnapshotId, selectedResource, activeContentType, selectedFolder, selectedChatId, itemSearch, oneDriveView, oneDriveSort, foldersReadyKey, contentSnapshots, archiveSelected, archiveFolder]);

  // Load the archive's real folder list (full nested paths) so the Online
  // Archive section renders its retained folder hierarchy instead of one flat
  // bucket. Archive folders are shared across kinds (mail/contacts), so this
  // fetches once per archive snapshot.
  const archiveId = contentSnapshots?.byContent?.archive?.snapshotId;
  const archiveListing = useRequest(useMemo(() =>
    archiveId && (activeContentType === 'mail' || activeContentType === 'contacts')
      ? () => SnapshotService.getArchiveFolders(archiveId, activeContentType) : null,
  [archiveId, activeContentType]));
  const archiveFolders = useMemo(() => archiveListing.data?.content ?? [], [archiveListing.data]);

  // Complete archive folder tree. /folders only returns folders that have
  // DIRECT items, so a nesting level that only holds more subfolders would be
  // missing and its children would render orphaned. Synthesize every ancestor
  // prefix so the full hierarchy (subfolder of subfolder …) always shows,
  // ordered parent-before-child by lexical path sort.
  // Parents are counted with what is under them, as in the mailbox tree (withParentFolders).
  const archiveTree = useMemo(() => withParentFolders(archiveFolders.map(f => ({ path: f.path, count: f.count })))
    .sort((a, b) => a.path.localeCompare(b.path)), [archiveFolders]);

  // Folder ticks still resolving their ids. Until they settle, selectedItems.size is a
  // running partial count: the counter says "Selecting N items…" and actions wait.
  const selectionPending: PendingFolder[] = [];

  // Folder of every row the user has loaded: tells whether a picked id is already inside a ticked folder.
  const [knownFolders, setKnownFolders] = useState(() => new Map<string, string>());
  const [indexedItems, setIndexedItems] = useState(recoveryItems);
  if (indexedItems !== recoveryItems) {
    setIndexedItems(recoveryItems);
    if (recoveryItems.length) {
      const next = new Map(knownFolders);
      for (const row of recoveryItems) next.set(row.id, row.folderPath || '');
      setKnownFolders(next);
    }
  }
  const tickedFolders = useMemo<Set<string>>(() => (siteFolderSelected.size ? siteFolderSelected
    : archiveSelected ? archiveFolderChecked
    : activeContentType === 'onedrive' ? oneDriveFolderSelected
    : activeContentType !== 'chats' ? genericFolderSelected : NO_FOLDERS),
  [siteFolderSelected, archiveSelected, archiveFolderChecked, activeContentType, oneDriveFolderSelected, genericFolderSelected]);
  // What restore / download send and what the counter shows (see folderScope).
  const selectionScope = folderScope({
    ticked: tickedFolders, selectedIds: selectedItems, folderOf: id => knownFolders.get(id),
    excluded: folderExcludedIds, folders: siteFolderSelected.size ? siteFolders : archiveSelected ? archiveFolders : folders,
  });
  const checkFolder = folderChecks(
    tickedFolders,
    selectionScope.itemIds.map(id => knownFolders.get(id) ?? ''),
    selectionScope.excludedItemIds.map(id => knownFolders.get(id) ?? ''),
  );
  function selectLoaded(checked: boolean) {
    if (activeContentType === 'chats') setThreadChatId(null);
    const { ids, exclusions } = selectLoadedRows(recoveryItems, checked, selectedItems, folderExcludedIds, tickedFolders);
    setSelectedItems(ids);
    setFolderExcludedIds(exclusions);
  }

  // Lazily loaded pages under a ticked folder show ticked (unless the user unticked the row). The site
  // view's rows are checked against the ticks where it renders them (isCovered).
  if (tickedFolders.size) {
    const add = recoveryItems.filter(it => !selectedItems.has(it.id) && isCovered(it.folderPath, tickedFolders)
      && !folderExcludedIds.has(it.id)).map(it => it.id);
    if (add.length) setSelectedItems(new Set([...selectedItems, ...add]));
  }

  // Append next page when itemPage advances (driven by the scroll handler
  // below). Separate effect so the fresh-load above doesn't re-run on every
  // scroll-triggered page bump. For the chats tab we PREPEND instead (older
  // messages go above), and preserve the user's scroll position so the
  // view doesn't yank when new rows appear at the top.
  useEffect(() => {
    if (!loadingMore || pagination.key !== requestKeyRef.current || !selectedSnapshotId || !activeContentType) return;
    const itemPage = pagination.page;
    // Calendar tab runs its own fetch in CalendarMonthView; skip the
    // infinite-scroll page-append path here so we don't duplicate.
    if (activeContentType === 'calendar') return;
    const myKey = requestKeyRef.current;
    const isChats = activeContentType === 'chats';
    // activeContentType is narrowed away from 'calendar' by the guard
    // above, so a fixed page size of 50 is correct here.
    const pageSize = 50;
    // Snapshot the scroll height BEFORE the next page lands so we can
    // anchor the viewport to the same content after prepending.
    const el = itemListRef.current;
    const prevScrollHeight = el ? el.scrollHeight : 0;
    const prevScrollTop = el ? el.scrollTop : 0;
    const isOneDrive = activeContentType === 'onedrive';
    const oneDriveRecent = isOneDrive && oneDriveView === 'recent';
    // Recent never paginates (hasMore is forced false above), so this
    // path is My Drive / mail / contacts / chats only — but keep the
    // parameters identical to the fresh load so an appended page can
    // never come back in a different order than the page above it.
    const effectiveFolder = oneDriveRecent || (isChats && selectedChatId) ? 'all' : selectedFolder;
    const sortParam = oneDriveRecent ? 'modified_desc' : (isOneDrive ? oneDriveSort : undefined);
    const _archiveEntry = contentSnapshots?.byContent?.archive;
    const _nextPage = (archiveSelected && _archiveEntry?.snapshotId)
      ? SnapshotService.listArchive(_archiveEntry.snapshotId, activeContentType as ContentTab, itemPage, pageSize, itemSearch, archiveFolder ?? undefined)
      : SnapshotService.listItems(
          selectedSnapshotId, itemPage, pageSize,
          activeContentType as ContentTab, effectiveFolder, itemSearch, sortParam,
          isChats ? selectedChatId ?? undefined : undefined,
        );
    _nextPage
      .then((data) => {
        if (myKey !== requestKeyRef.current) return;  // filter changed mid-fetch
        if (isChats) {
          // Older page = reverse within the page, then PREPEND so older
          // content shows up above what the user is already reading.
          const olderReversed = [...data.content].reverse();
          setRecoveryItems(prev => [...olderReversed, ...prev]);
          requestAnimationFrame(() => {
            if (myKey !== requestKeyRef.current) return;
            const el2 = itemListRef.current;
            if (el2) el2.scrollTop = prevScrollTop + (el2.scrollHeight - prevScrollHeight);
            // Keep auto-bumping while the list still doesn't overflow
            // and more pages exist — otherwise scroll-up can never fire.
            if (el2 && itemPage < (data.totalPages || 1) &&
                el2.scrollHeight <= el2.clientHeight + 200) {
              requestNextPage(itemPage);
            }
          });
        } else {
          setRecoveryItems(prev => [...prev, ...data.content]);
        }
        setHasMore(itemPage < (data.totalPages || 1));
        setPagination({ ...pagination, status: 'ready' });
      })
      .catch(() => {
        if (myKey === requestKeyRef.current) setPagination({ ...pagination, status: 'failed' });
      });
  }, [pagination, loadingMore, selectedSnapshotId, activeContentType, oneDriveView,
    selectedChatId, selectedFolder, oneDriveSort, contentSnapshots?.byContent?.archive,
    archiveSelected, archiveFolder, itemSearch, requestNextPage]);

  // Infinite-scroll trigger. For non-chat tabs it fires near the BOTTOM of
  // the list (within 200px) so pagination feels truly end-of-page. For
  // chats it fires near the TOP, because older messages live above the
  // fold in the reverse-chronological layout.
  //
  // Chats extra safety:
  //   1. Only fire after the initial auto-scroll-to-bottom has marked the
  //      ref — before that `scrollTop=0` is the RENDER default, not a user
  //      intent.
  //   2. Require the list to actually overflow (scrollHeight > clientHeight
  //      + 200) — otherwise a small page keeps `scrollTop=0` forever and
  //      we'd fire in a loop.
  const handleItemListScroll = useCallback(() => {
    const el = itemListRef.current;
    if (!el || itemsLoading || loadingMore || !hasMore) return;
    const isChats = activeContentType === 'chats';
    if (isChats) {
      const marker = `${selectedSnapshotId}|${activeContentType}`;
      if (chatsAutoScrolledRef.current !== marker) return; // initial autoscroll hasn't run
      if (el.scrollHeight <= el.clientHeight + 200) return; // not scrollable yet
      if (el.scrollTop <= 200) requestNextPage(pagination.page);
    } else {
      const remaining = el.scrollHeight - (el.scrollTop + el.clientHeight);
      if (remaining <= 200) requestNextPage(pagination.page);
    }
  }, [itemsLoading, loadingMore, hasMore, activeContentType, selectedSnapshotId, pagination.page, requestNextPage]);

  // Clear preview + drop EVERY form of selection (item-level checkboxes
  // AND folder-level bulk-select) when the snapshot, tab, or active
  // folder changes. Without this, ids from one scope leak into another
  // (Download/Recover would act on stale ids — e.g. Inbox ticks
  // surviving a switch to Deleted, or OneDrive bulk-folder picks
  // re-appearing when navigating back to a folder you'd left).
  // For Azure DB the "active tab" lives in `?tab=configuration|database
  // |schema` (URL-synced inside AzureDbView), not in activeContentType —
  // include that value so switching between Configuration / Database /
  // Schema also resets the checkbox state.
  const selectionKey = JSON.stringify([resourceKey, selectedSnapshotId, activeContentType, searchParams.get('tab'),
    selectedFolder, selectedChatId, archiveSelected, archiveFolder]);
  const [previousSelection, setPreviousSelection] = useState(selectionKey);
  if (previousSelection !== selectionKey) {
    setPreviousSelection(selectionKey);
    setSelectedItem(null);
    setSelectedItems(new Set());
    setThreadChatId(null);
    setOneDriveFolderSelected(new Set());
    // A click in the other mailbox switches snapshots. Carry only the
    // folder that triggered the switch across this selection reset.
    const pending = pendingFolder;
    setPendingFolder(null);
    setGenericFolderSelected(new Set(pending && !archiveSelected && !pending.archive ? [pending.path] : []));
    setArchiveFolderChecked(new Set(pending && archiveSelected && pending.archive ? [pending.path] : []));
    setSiteFolderSelected(new Set());
    setFolderExcludedIds(new Set());
    setKnownFolders(new Map());
    // Online Archive navigates by archiveFolder, not selectedFolder: opening Big-Real kept 50 rows picked
    // in "all archive" view (1,405 selected for a 1,355-message folder). Opening a folder starts clean.
  }

  // Left-panel grouping is uniform across mail / onedrive / contacts /
  // chats — all driven by the active tab's snapshot's distinct folder_paths.
  // Chats use "chats/<friendly name>" as their path. Calendar has its own
  // layout and skips this entirely.
  //
  const resolveChat = useEffectEvent((folders: SnapshotFolder[]) =>
    initialChatSelection(folders, searchParams.get('chatId'), searchParams.get('folder')));
  const snapId = selectedResource && activeContentType !== 'calendar'
    && !DEDICATED_RECOVERY_VIEWS.has(selectedResource.kind)
    && (!contentSnapshots?.resourceId || contentSnapshots.resourceId === resourceKey)
    ? folderSnapshotId : null;
  const readyKey = snapId ? `${snapId}|${activeContentType}` : '';
  const folderView = JSON.stringify([resourceKey, readyKey, folderRetry]);
  const [currentFolderView, setCurrentFolderView] = useState('');
  if (currentFolderView !== folderView) {
    setCurrentFolderView(folderView);
    const cached = folderCache.get(readyKey);
    setFoldersLoadingMore(false);
    setFolderLoadFailed(false);
    setFolders(cached?.folders ?? []);
    setCollapsedFolders(new Set());
    setFoldersHasMore(cached?.hasMore ?? false);
    setFoldersLoading(!!snapId && !cached);
    setFoldersReadyKey(cached ? readyKey : '');
    if (cached && activeContentType === 'chats') {
      const selection = initialChatSelection(cached.folders, searchParams.get('chatId'), searchParams.get('folder'));
      setSelectedChatId(selection.chatId);
      setSelectedFolder(selection.folder);
    }
  }

  const hasCachedFolders = useEffectEvent((key: string) => folderCache.has(key));
  useEffect(() => {
    if (!snapId) {
      folderCursor.current = null;
      foldersKeyRef.current++;
      foldersInflightRef.current = '';
      return;
    }
    const cached = hasCachedFolders(readyKey);
    // StrictMode in dev intentionally mounts/unmounts each effect twice
    // — guard against the duplicate call landing on the same (snap, tab)
    // pair. In production builds this is a no-op.
    const inflightKey = `${snapId}|${activeContentType}|1`;
    if (foldersInflightRef.current === inflightKey) return;
    foldersInflightRef.current = inflightKey;

    // Pass the item_type so the backend can auto-resolve to the right
    // Tier-2 sibling snapshot if the caller's snapshotId is for a
    // different resource (e.g. the ENTRA_USER parent or the Calendar
    // sibling). Without this, opening the Chats tab against the
    // parent's snapshot id returned the parent's folders (or none) —
    // the left-panel thread list ended up empty even though the
    // user had thousands of chat messages under the USER_CHATS
    // sibling. Mirrors the auto-resolve already live on /chats,
    // /mail, /calendar and /contacts.
    const TYPE_BY_TAB: Record<string, string | undefined> = {
      mail: 'EMAIL',
      chats: 'TEAMS_CHAT_MESSAGE',
      calendar: 'CALENDAR_EVENT',
      contacts: 'USER_CONTACT',
      archive: 'ARCHIVE_ITEM',
      // Without this the folders request goes out untyped, the backend
      // can't auto-resolve to the USER_ONEDRIVE sibling, and My Drive
      // shows root files with zero folder rows (2026-07-13).
      onedrive: 'ONEDRIVE_FILE',
    };
    const itemTypeForFolders = TYPE_BY_TAB[activeContentType];

    // First-load size. 500 is the server's hard cap and is still small
    // bytes-wise (just folder name + count per row). Applied across every
    // tab — chats routinely break 100, and mail with deep custom-folder
    // hierarchies can also exceed 50 on power users. With this in place
    // virtually every tenant sees their full folder list without needing
    // to scroll the left rail. Infinite-scroll stays wired up as a safety
    // net for the rare tenant with >500 folders.
    const firstPageSize = 500;

    const myKey = ++foldersKeyRef.current;
    folderCursor.current = { snapId, itemType: itemTypeForFolders, size: firstPageSize, page: 1, busy: false };
    SnapshotService.getFolders(snapId, itemTypeForFolders, 1, firstPageSize)
      .then((resp) => {
        const data = resp.content;
        const folderList = [{ path: '', count: data.reduce((sum, f) => sum + f.count, 0) }, ...data];
        // Warm the cache even if this response is stale for the CURRENT
        // view — it's keyed by its own request identity, so a revisit
        // still benefits. The guard below protects live state only.
        setFolderCache(previous => {
          const next = new Map(previous);
          swrCachePut(next, readyKey, { folders: folderList, hasMore: !!resp.hasMore });
          return next;
        });
        if (myKey !== foldersKeyRef.current) return; // stale — a newer request started
        if (!cached) {
          setFolders(folderList);
          setFoldersHasMore(!!resp.hasMore);
          // Chats tab: no "All" — auto-pick the top chat so the message list
          // opens on real content instead of an aggregate view.
          if (activeContentType === 'chats') {
            const selection = resolveChat(data);
            setSelectedChatId(selection.chatId);
            setSelectedFolder(selection.folder);
          }
        }
        // else: background revalidate after a cache hit. Folder listings
        // are immutable per snapshot id — re-setting state would clobber
        // infinite-scroll appends and re-yank a chat the user selected.
        // Mark folders ready for this identity (idempotent on revalidate)
        // — this is what un-gates the chats items fetch, replacing the
        // old foldersLoading dependency.
        setFoldersReadyKey(readyKey);
      })
      .catch((err) => {
        if (myKey !== foldersKeyRef.current) return;
        console.error(err);
        if (!cached) setFolderLoadFailed(true);
        // Unblock the chats items gate even on failure — mirrors the old
        // behavior where foldersLoading flipped false and items proceeded
        // with the aggregate (folder='all') view.
        setFoldersReadyKey(readyKey);
      })
      .finally(() => {
        if (myKey === foldersKeyRef.current) {
          setFoldersLoading(false);
          foldersInflightRef.current = '';
        }
      });
  }, [folderView, activeContentType, snapId, readyKey]);

  const handleFolderListScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const cursor = folderCursor.current;
    if (!cursor || cursor.busy || foldersLoading || !foldersHasMore) return;
    const el = e.currentTarget;
    if (el.scrollTop + el.clientHeight < el.scrollHeight - 80) return;

    cursor.busy = true;
    setFoldersLoadingMore(true);
    SnapshotService.getFolders(cursor.snapId, cursor.itemType, cursor.page + 1, cursor.size)
      .then((resp) => {
        if (cursor !== folderCursor.current) return;
        cursor.page++;
        setFolders((prev) => {
          const seen = new Set(prev.map(f => f.chatId ?? f.path));
          const appended = resp.content.filter(f => !seen.has(f.chatId ?? f.path));
          return [...prev, ...appended];
        });
        setFoldersHasMore(!!resp.hasMore);
      })
      .catch(console.error)
      .finally(() => {
        if (cursor !== folderCursor.current) return;
        cursor.busy = false;
        setFoldersLoadingMore(false);
      });
  }, [foldersLoading, foldersHasMore]);

  const handleResourceSelect = (resource: ResourceWithBackups) => {
    if (selectedResource?.id === resource.id) {
      // Already selected, do nothing
      return;
    }
    setSelectedResource(resource);
    setSelectedItem(null);
    setSelectedItems(new Set());
    // Resource switch: new resource means a completely different data set,
    // so drop the per-tab navigation state (tab/folder/view) instead of
    // merging — keeping them would try to restore a folder that may not
    // exist in the new resource's snapshot.
    setSearchParams({ resourceId: resource.id });
  };

  const toggleSelectItem = (itemId: string) => {
    if (activeContentType === 'chats') setThreadChatId(null);
    const deselecting = selectedItems.has(itemId);
    setSelectedItems(prev => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
    // Folder-checkbox interplay: un-ticking a row while a folder is
    // ticked must be an EXCLUSION, not just an id removal — the folder
    // path is still forwarded and its server-side expansion would put
    // the item straight back into the restore/export. Re-ticking lifts
    // the exclusion. Excluding an id outside every ticked folder is a
    // harmless no-op in the resolver.
    if (deselecting && tickedFolders.size > 0) {
      setFolderExcludedIds(prev => new Set(prev).add(itemId));
    } else if (!deselecting && folderExcludedIds.has(itemId)) {
      setFolderExcludedIds(prev => {
        const next = new Set(prev);
        next.delete(itemId);
        return next;
      });
    }
  };


  // Folder checkbox (Mail / Contacts / Calendar folders, Online Archive folders). A tick is the folder's
  // PATH: restore / download send it and the server expands it, subfolders included (folder_resolver), so
  // no folder is ever enumerated in the browser, whatever its size. Loaded rows under it show ticked (the
  // effect below keeps lazy-loaded pages in step); unticking one of them makes it an exclusion. The count
  // comes from the server's folder counts (folderScope). Chats and OneDrive have their own handlers.
  const toggleFolderTick = useCallback((folderPath: string, ticked: Set<string>,
                                        setTicked: React.Dispatch<React.SetStateAction<Set<string>>>) => {
    if (!folderPath.trim() || (!ticked.has(folderPath) && isCovered(folderPath, ticked))) return;
    const untick = ticked.has(folderPath);
    setTicked(prev => toggleFolderRoot(prev, folderPath));
    const under = (id: string) => isCovered(knownFolders.get(id), [folderPath]);
    if (untick) {
      // Rows this tick covered go, unless another tick still covers them; its exclusions lapse.
      const others = [...ticked].filter(t => t !== folderPath);
      setSelectedItems(prev => new Set([...prev].filter(id => !under(id) || isCovered(knownFolders.get(id), others))));
      setFolderExcludedIds(prev => new Set([...prev].filter(id => !under(id))));
      return;
    }
    // (Re)ticking means "everything in it": earlier exclusions under it lapse.
    const loaded = [...knownFolders].filter(([, folder]) => isCovered(folder, [folderPath])).map(([id]) => id);
    setSelectedItems(prev => new Set([...prev, ...loaded]));
    setFolderExcludedIds(prev => new Set([...prev].filter(id => !under(id))));
  }, [knownFolders]);

  const switchMailbox = useCallback((archive: boolean, path: string) => {
    setPendingFolder({ archive, path });
    setRecoveryItems([]);
    setSelectedItems(new Set());
    setArchiveFolder(null);
    setArchiveSelected(archive);
  }, []);

  const handleGenericFolderCheck = useCallback((folderPath: string) => {
    if (!selectedSnapshotId || !selectedResource) return;
    if (archiveSelected) return switchMailbox(false, folderPath);
    toggleFolderTick(folderPath, genericFolderSelected, setGenericFolderSelected);
  }, [selectedSnapshotId, selectedResource, genericFolderSelected, toggleFolderTick, archiveSelected, switchMailbox]);

  const handleArchiveFolderCheck = useCallback((folderPath: string) => {
    if (!contentSnapshots?.byContent?.archive?.snapshotId) return;
    if (!archiveSelected) return switchMailbox(true, folderPath);
    toggleFolderTick(folderPath, archiveFolderChecked, setArchiveFolderChecked);
  }, [contentSnapshots, archiveFolderChecked, toggleFolderTick, archiveSelected, switchMailbox]);

  // OneDrive folder (or the whole drive at "/"): the same path tick — a drive of any size is never
  // enumerated; restore / download send the path and the server expands it.
  const handleOneDriveFolderCheck = useCallback((folderPath: string) => {
    if (!selectedSnapshotId) return;
    toggleFolderTick(folderPath, oneDriveFolderSelected, setOneDriveFolderSelected);
  }, [selectedSnapshotId, oneDriveFolderSelected, toggleFolderTick]);

  // SharePoint site / group Files: the view pages one folder at a time and reports what it loaded.
  const siteTickRef = useRef({ ticked: siteFolderSelected, excluded: folderExcludedIds });
  React.useLayoutEffect(() => {
    siteTickRef.current = { ticked: siteFolderSelected, excluded: folderExcludedIds };
  }, [siteFolderSelected, folderExcludedIds]);
  const onSiteRows = useCallback((rows: Array<{ id: string; folderPath?: string | null }>) => {
    setKnownFolders(previous => {
      const next = new Map(previous);
      for (const r of rows) next.set(r.id, r.folderPath || '');
      return next;
    });
    const { ticked, excluded } = siteTickRef.current;
    const add = rows.filter(r => isCovered(r.folderPath || '', ticked) && !excluded.has(r.id)).map(r => r.id);
    if (add.length) setSelectedItems(prev => new Set([...prev, ...add]));
  }, []);
  const siteSelection: SiteSelection = {
    ticked: siteFolderSelected,
    checkFolder,
    onTick: (path: string) => toggleFolderTick(path, siteFolderSelected, setSiteFolderSelected),
    onRows: onSiteRows,
    onFolders: setSiteFolders,
  };
  // Planner / To Do: ticks are task rows; the plan, bucket and details they need are added at the dialogs.
  const [taskRows, setTaskRows] = useState<TaskRow[]>([]);
  const onTaskRows = useCallback((rows: TaskRow[]) => { setTaskRows(rows); setSelectedItems(new Set()); }, []);
  const tickTasks = useCallback((ids: string[], checked: boolean) => setSelectedItems(prev => {
    const next = new Set(prev);
    for (const id of ids) if (checked) next.add(id); else next.delete(id);
    return next;
  }), []);
  // Its "clear" (drill in / out) also drops the folder ticks.
  const clearSiteSelection = useCallback((ids: string[], checked: boolean) => {
    setSelectedItems(checked ? new Set(ids) : new Set());
    setSiteFolderSelected(new Set());
    setFolderExcludedIds(new Set());
  }, []);

  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloadModalOpen, setDownloadModalOpen] = useState(false);
  // Imperative handle to the Azure VM view so the toolbar Download
  // button can dispatch to its per-tab download logic (config JSON
  // on the Virtual machine tab, file/ZIP on Volumes, etc).
  const vmViewRef = useRef<AzureVmViewHandle | null>(null);
  // Selection info reported by the VM view — the Volumes tab tracks
  // file-browser checkbox counts here since those aren't
  // SnapshotItems and can't live in `selectedItems`.
  const [vmSelectionInfo, setVmSelectionInfo] = useState<{ tab: string; count: number } | null>(null);
  // True while a non-modal download (VM content) is in flight so we
  // can gray out the toolbar Download button. Downloads that go
  // through DownloadModal don't need this — the modal itself owns
  // the click-once-per-download contract.
  const [inlineDownloadRunning, setInlineDownloadRunning] = useState(false);
  const [inlineDownloadError, setInlineDownloadError] = useState<string | null>(null);

  useArchiveUpdates(recoveryItems, selectedItem?.id, done => {
    setRecoveryItems(prev => prev.map(row => done.get(row.id) ?? row));
    setSelectedItem(prev => (prev && done.get(prev.id)) ?? prev);
  });

  const handleItemSelect = async (item: RecoveryItem) => {
    setSelectedItem(item);
    const raw = item.metadata?.raw;
    // An archive item that is not converted has nothing to fetch: its content is the stored original.
    if (item.itemType === 'ARCHIVE_ITEM' && archiveState(item) !== 'enriched') return;
    if (!raw || Object.keys(raw).length === 0) {
      try {
        const result = await SnapshotService.getItemContent(selectedSnapshotId, item.id);
        if (result.content && Object.keys(result.content).length > 0) {
          setSelectedItem({ ...item, metadata: { ...item.metadata, raw: result.content } });
        }
      } catch {
        // ignore — preview will show what it has
      }
    }
  };

  const workspaceId = selectedResource?.kind === 'power_bi'
    ? tabSnapshots.find(s => s.id === selectedSnapshotId && s.resourceId === selectedResource.id
      && s.status === 'COMPLETED')?.id : undefined;
  const workspace = usePowerBiPoint(workspaceId);
  const workspaceSelection = workspace?.items.filter(item => selectedItems.has(item.id)) ?? [];
  const invalidWorkspaceSelection = selectedResource?.kind === 'power_bi'
    && (workspaceSelection.length !== selectedItems.size
      || workspaceSelection.some(item => !item.blobPath || item.isDeleted));
  const groupView = ['m365_group', 'entra_group', 'teams_channel'].includes(selectedResource?.kind ?? '');
  const chatView = groupView ? groupTeamsTab === 'channels'
    : selectedResource?.kind !== 'power_bi' && activeContentType === 'chats';
  const recoverNote = chatView ? 'Chat messages are available for download only.'
    : groupView && groupTeamsTab === 'mail' ? 'Group conversations are available for download only.'
    : workspaceSelection.some(item => !canRestoreArtifact(item))
      ? 'Deselect download-only files to recover the other Power BI items.' : undefined;

  const handleRecover = () => {
    if (!selectedSnapshotId || recoverNote || invalidWorkspaceSelection) return;
    // Azure DB resources open a dedicated modal — restoring rebuilds
    // the whole database, so content-type selection (Config/Database/
    // Schema) doesn't matter and we don't require items to be ticked.
    const kind = selectedResource?.kind;
    if (kind === 'azure_sql' || kind === 'azure_postgresql' || kind === 'azure_postgresql_single') {
      setAzureDbRecoverOpen(true);
      return;
    }
    // On the Calendar tab the sidebar filter (Event Type / Calendar)
    // is a "soft" selection — nothing lands in selectedItems unless the
    // user individually ticks an event inside the hover tooltip.
    // Mirror handleDownload: when no items are explicitly ticked but the
    // filter has narrowed to a non-empty set, treat that filter set as
    // the recover scope so the button works consistently with what the
    // UI is showing.
    // `calendarFilterActive` mirrors the toolbar's enable rule exactly
    // (QA TMV-001) so an unfiltered, unselected calendar can never reach
    // the restore modal even if the button state is ever wrong again.
    if (activeContentType === 'calendar' && selectedItems.size === 0
        && calendarFilterActive && calendarScope.count > 0) {
      // A scope we can't express is a hard stop, never an approximation:
      // widening it would restore events the filter excluded, and trimming
      // the id list would silently restore the wrong set.
      if (calendarScope.error) {
        setInlineDownloadError(calendarScope.error);
        return;
      }
      setInlineDownloadError(null);
      setRestoreModalOpen(true);
      return;
    }
    // Folder checkbox selection (mail / contacts / etc.) — the async
    // pagination walk hydrates selectedItems, but we open the modal
    // immediately because folderPaths is forwarded to the backend
    // resolver regardless. Works even if the walk finds zero rows.
    if (selectedItems.size === 0 &&
        (genericFolderSelected.size > 0 || (archiveSelected && archiveFolderChecked.size > 0))) {
      setRestoreModalOpen(true);
      return;
    }
    // A ticked site folder is a selection although none of its rows were loaded.
    if (selectedItems.size === 0 && selectionScope.count === 0) return;
    setRestoreModalOpen(true);
  };
  const [azureDbRecoverOpen, setAzureDbRecoverOpen] = useState(false);

  // Calendar sidebar's currently-filtered selection, as a SCOPE rather
  // than a raw id list. Empty filter = every event; otherwise only what
  // the sidebar checkboxes leave visible. `itemIds` is populated while the
  // selection fits the request-body budget; past that `folderPaths` carries
  // a scope the backend resolves itself, and `error` means the selection
  // can be expressed neither way and must not be submitted. See
  // calendarSelectionScope — enumerating 35,026 ids here put the export
  // POST over the 1 MiB nginx default and 413'd Download AND Recover on
  // the heaviest account.
  const [calendarScope, setCalendarScope] = useState<CalendarSelectionScope>(
    { itemIds: [], folderPaths: [], count: 0 },
  );
  // True only while the calendar sidebar has actually narrowed the grid
  // (an event-type and/or a per-calendar filter is ticked). Without this
  // the scope above — which defaults to "every event" — read as a
  // selection and armed Download / Recover with nothing selected
  // (QA TMV-001).
  const [calendarFilterActive, setCalendarFilterActive] = useState(false);
  // Per-calendar folder paths the user ticked in the "Calendar" filter
  // section of the calendar sidebar (e.g. "Calendar/Default",
  // "Calendar/United States holidays"). Forwarded to DownloadModal as
  // ``folderPaths`` so PST export becomes available and the backend
  // produces one PST per selected source-calendar.
  const [selectedCalendarPaths, setSelectedCalendarPaths] = useState<string[]>([]);
  const handleDownload = () => {
    if (!selectedSnapshotId || invalidWorkspaceSelection) return;
    setDownloadError(null);
    // Azure DB gets its own download path — the generic DownloadModal
    // can't emit per-tab formats (config → JSON, table → CSV, schema →
    // original extension, multi-select → ZIP with folder structure).
    // We route to /azure-db/export which streams exactly that.
    const kind = selectedResource?.kind;
    const isAzureDb = kind === 'azure_sql' || kind === 'azure_postgresql' || kind === 'azure_postgresql_single';
    if (isAzureDb) {
      const rawTab = searchParams.get('tab') || 'configuration';
      const activeDbTab: 'configuration' | 'database' | 'schema' =
        rawTab === 'database' || rawTab === 'schema' ? rawTab : 'configuration';

      // Nothing selected → ask the backend for "every item of this
      // tab's item_type". Something selected → send the explicit IDs.
      // The main page's `recoveryItems` doesn't carry Azure DB items
      // (those live inside AzureDbView's local state), so the item_id
      // list here would always be empty on unticked clicks — the type
      // fallback keeps the implicit download working.
      const bucket = activeDbTab === 'configuration'
        ? 'AZURE_DB_CONFIG'
        : activeDbTab === 'schema'
          ? 'AZURE_DB_SCHEMA_FILE'
          : 'AZURE_DB_TABLE';
      const url = selectedItems.size > 0
        ? API.SNAPSHOTS.AZURE_DB_EXPORT(selectedSnapshotId, Array.from(selectedItems))
        : API.SNAPSHOTS.AZURE_DB_EXPORT_BY_TYPE(selectedSnapshotId, bucket);
      // Anchor click → browser handles the stream + filename header.
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }

    // If we're on the calendar tab and the user hasn't ticked any
    // individual events, inherit the sidebar's filtered set as the
    // download scope so "Meeting" + "Online Meeting" (or any combo)
    // narrows what lands in the export.
    if (activeContentType === 'calendar' && selectedItems.size === 0
        && calendarFilterActive && calendarScope.count > 0) {
      if (calendarScope.error) {
        setInlineDownloadError(calendarScope.error);
        return;
      }
    }
    // Reset any previous inline error so the user gets a clean slate
    // for each new click.
    setInlineDownloadError(null);
    // Azure VM downloads don't go through the standard export modal
    // — the VM view has a per-tab handler that either serialises the
    // live ARM JSON or zips up Volume files via Run Command. The
    // toolbar button stays disabled via `inlineDownloadRunning`
    // while the promise is in-flight so the user can't double-click
    // and kick off the same read twice.
    if (selectedResource?.kind === 'azure_vm' && vmViewRef.current) {
      if (inlineDownloadRunning) return;
      setInlineDownloadRunning(true);
      setInlineDownloadError(null);
      vmViewRef.current.download()
        .catch(e => {
          console.error('VM download failed:', e);
          setInlineDownloadError(e instanceof Error ? e.message : String(e).slice(0, 200));
        })
        .finally(() => {
          setInlineDownloadRunning(false);
        });
      return;
    }
    setDownloadModalOpen(true);
  };

  // Text search is server-side (resourcesReq.q); only the kind filter
  // runs on the loaded rows.
  const filteredResources = resources.filter(r => !kindFilter || r.kind === kindFilter);
  // Footer state for pages after the first (page-1 status sits in the sticky banner).
  const moreFetching = resourcesFetching && resourcesReq.page > 1;
  const moreError = !resourcesFetching && resourcesError && resourcesReq.page > 1;

  // Loading state
  if (resourcesLoading) {
    return (
      <div className="recovery-page">
        <LoadingState message="Loading recovery data..." />
      </div>
    );
  }

  const point = snapshotsLoading || resolverFailed || missingTab ? undefined
    : actionPoint(selectedSnapshotId, tabSnapshots,
      archiveSelected ? contentSnapshots?.byContent.archive : activeContentEntry, archiveSelected);
  const selectedRecoveryItems = selectedResource?.kind === 'power_bi'
    ? workspaceSelection : recoveryItems.filter((item) => selectedItems.has(item.id));
  const restoreItemName = selectedRecoveryItems.length === 1
    ? selectedRecoveryItems[0].name
    : selectedRecoveryItems.length > 1
      ? `${selectedRecoveryItems.length} items`
      : undefined;
  const restoreItemType = selectedRecoveryItems.length > 0 && selectedRecoveryItems.every((item) => item.itemType === selectedRecoveryItems[0].itemType)
    ? selectedRecoveryItems[0].itemType
    : undefined;

  // No resources with backups (an unfiltered load came back empty — not a
  // search miss or a failed request)
  if (resources.length === 0 && !resourcesQuery && !resourcesError) {
    return (
      <div className="recovery-page">
        <div className="loading-container">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: 48, height: 48, color: '#94a3b8' }}>
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            <line x1="2" y1="2" x2="22" y2="22" stroke="#94a3b8" strokeWidth="2" />
          </svg>
          <p style={{ marginTop: 16, fontSize: 16, fontWeight: 600, color: '#0f172a' }}>No backups available</p>
          <p style={{ color: '#64748b', marginBottom: 24, textAlign: 'center' }}>
            No resources in this tenant have been backed up yet.<br />
            Please run a backup first from the Protection page.
          </p>
          <button className="action-button recover" onClick={() => navigate(-1)}>
            Go Back
          </button>
        </div>
      </div>
    );
  }

  function renderResourceRecovery(selectedResource: ResourceWithBackups) {
    function renderResourceContent() {
      if (selectedResource.kind === 'sharepoint_site') {
        return (
          /* SharePoint sites: a single "Site" content-type tab at the
             top (parity with the Mail/OneDrive/... tab bar on other
             kinds) plus a two-option left rail (Site content / Subsites)
             in a full-width middle panel. Reuses OneDrive's
             od-layout-mode so the middle panel absorbs the right-
             preview space. */
          <>
            <div className="content-type-tabs">
              <button className="content-tab active" type="button">Site</button>
            </div>
            <div className="three-panel-layout od-layout-mode">
              <SharePointView
                resourceId={selectedResource.id}
                siteId={selectedResource.external_id}
                siteName={selectedResource.name}
                snapshots={snapshots}
                selectedItems={selectedItems}
                onToggleItem={toggleSelectItem}
                onSelectAll={clearSiteSelection}
                siteSelection={siteSelection}
              />
            </div>
          </>
        );
      }
      if (isTaskKind(selectedResource.kind)) {
        return (
          <TasksView
            key={selectedResource.id}
            kind={selectedResource.kind}
            snapshotId={selectedSnapshotId}
            selectedItems={selectedItems}
            onTick={tickTasks}
            onRows={onTaskRows}
            preview={item => <ItemPreview item={item as RecoveryItem} />}
          />
        );
      }
      if (selectedResource.kind === 'power_bi') {
        return (
          <PowerBiFilesView
            snapshotId={workspaceId}
            point={workspace}
            selectedItems={selectedItems}
            onToggleItem={toggleSelectItem}
            onSelectAll={(ids, checked) => {
              if (checked) setSelectedItems(new Set(ids));
              else setSelectedItems(new Set());
            }}
          />
        );
      }
      if (selectedResource.kind === 'entra_directory') {
        return (
          /* Azure Active Directory singleton: 8-tab header (Users
             / Groups / Roles / Security / Audit / Applications /
             Intune / Administrative Units). Items filtered from
             the latest snapshot by item_type. */
          <EntraDirectoryView
            resourceId={selectedResource.id}
            tenantId={tenantId || ''}
            snapshots={snapshots}
            selectedItems={selectedItems}
            onToggleItem={toggleSelectItem}
            onSelectAll={(ids, checked) => {
              if (checked) setSelectedItems(new Set(ids));
              else setSelectedItems(new Set());
            }}
          />
        );
      }
      if (selectedResource.kind === 'azure_vm') {
        return (
          /* Azure VM: Virtual machine / Volumes / Disks / Network
             interfaces / Public IP addresses. Items filtered from
             the latest snapshot by AZURE_VM_* item_type. */
          <AzureVmView
            ref={vmViewRef}
            resourceId={selectedResource.id}
            snapshots={snapshots}
            selectedItems={selectedItems}
            onToggleItem={toggleSelectItem}
            onSelectAll={(ids, checked) => {
              if (checked) setSelectedItems(new Set(ids));
              else setSelectedItems(new Set());
            }}
            overrideSnapshotId={selectedSnapshotId}
            onSelectionInfoChange={setVmSelectionInfo}
          />
        );
      }
      if ((selectedResource.kind === 'azure_sql' || selectedResource.kind === 'azure_postgresql' || selectedResource.kind === 'azure_postgresql_single')) {
        return (
          /* Azure SQL + PostgreSQL: Configuration / Data / Schema
             tabs filtered by item_type suffix. Same shape handles
             AZURE_SQL_DB + AZURE_POSTGRESQL + AZURE_POSTGRESQL_SINGLE. */
          <AzureDbView
            resourceId={selectedResource.id}
            snapshots={snapshots}
            selectedItems={selectedItems}
            onToggleItem={toggleSelectItem}
            onSelectAll={(ids, checked) => {
              if (checked) setSelectedItems(new Set(ids));
              else setSelectedItems(new Set());
            }}
            overrideSnapshotId={selectedSnapshotId}
          />
        );
      }
      if ((selectedResource.kind === 'm365_group' || selectedResource.kind === 'teams_channel' || selectedResource.kind === 'entra_group')) {
        return (
          /* Microsoft 365 Groups + Teams + Entra groups: three content
             surfaces — Site (SharePoint-backing site items), Mail
             (group mailbox threads/posts), Team Channels (channel
             messages). Items filtered client-side from the latest
             snapshot by item_type prefix. */
          <GroupTeamsView
            resourceId={selectedResource.id}
            snapshots={snapshots}
            selectedItems={selectedItems}
            onToggleItem={toggleSelectItem}
            onSelectAll={clearSiteSelection}
            siteSelection={siteSelection}
            activeTab={groupTeamsTab}
            onTabChange={setGroupTeamsTab}
          />
        );
      }
      function renderContentPanels() {
        if (snapshotsLoading) return <div className="loading-container" role="status">Loading recovery points…</div>;
        if (resolverFailed) return (
          <div className="empty-state" role="alert">
            <p>Could not load recovery points for this resource.</p>
            <button type="button" onClick={() => setSnapshotRetry(n => n + 1)}>Retry recovery points</button>
          </div>
        );
        if (missingTab) return (
          <div className="empty-state" role="status">
            <p>No {CONTENT_TAB_LABELS[activeContentType as ContentTab]} backup is available for this resource.</p>
          </div>
        );
        const folderFailure = folderLoadFailed && (
          <div className="folder-empty" role="alert">
            <p>{activeContentType === 'chats' ? 'Could not load conversations.' : 'Could not load folders.'}</p>
            <button type="button" onClick={() => setFolderRetry(n => n + 1)}>Retry folder list</button>
          </div>
        );
        const loadFailure = itemLoadError && (
          <div className="empty-state" role="alert">
            <p>{itemLoadError}</p>
            <button type="button" onClick={() => setItemRetry(n => n + 1)}>Retry loading items</button>
          </div>
        );
        function emptyMessage() {
          if (itemSearch) return `No items match “${itemSearch}”`;
          if (activeContentType === 'chats') return selectedChatId
            ? 'No messages in this conversation at this recovery point.'
            : 'No messages at this recovery point.';
          if (selectedFolder && selectedFolder !== 'all') return 'This folder is empty at this recovery point.';
          return activeContentType === 'contacts' ? 'No contacts at this recovery point.' : 'No messages at this recovery point.';
        }
        function renderFolderItemsPanel() {
          return <>
            {/* Left Panel: tab-aware groupings.
                    - Mail / OneDrive / Contacts → folder tree.
                    - Chats → list of chats (display name + message count).
                    Clicking a row filters the items list via the `group`
                    parameter. "All" resets the filter. */}
            <div className="panel-left" ref={folderListRef} onScroll={handleFolderListScroll}>
              <div className={`folder-list${activeContentType !== 'chats' ? ' folder-list--tree' : ''}`}>
                {/* "All" aggregates across every folder — useful on mail /
                        onedrive / contacts to see the flat stream. On the
                        chats tab we skip it: each chat is a standalone
                        conversation, so "all messages from every chat mixed
                        together" isn't useful — the top chat is auto-
                        selected in the folders-load effect instead.

                        Scroll handler note: this used to live on .folder-list,
                        but .folder-list is a non-scrolling content wrapper —
                        the actual scroll viewport is .panel-left
                        (overflow-y: auto in Recovery.css). React onScroll
                        doesn't bubble, so attaching the handler to the
                        non-scrolling child meant it never fired, and the
                        infinite-scroll page advancement was dead. Moving it
                        up to the real scroller restores the loading-more
                        indicator + page fetch at the rail bottom. With the
                        first-load size also bumped to 500, this code path is
                        now mostly a safety net for >500-folder tenants. */}
                {activeContentType !== 'chats' && (
                  <button
                    className={`folder-item ${selectedFolder === 'all' && !archiveSelected ? 'active' : ''}`}
                    onClick={() => { setArchiveSelected(false); patchSearchParams({ folder: null }); }}
                  >
                    <span className="folder-twisty folder-twisty--leaf" aria-hidden="true" />
                    <span className="folder-glyph">
                      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" /></svg>
                    </span>
                    <span className="folder-name">All</span>
                  </button>
                )}
                {foldersLoading && (
                  <div className="folder-loading">
                    <div className="spinner-sm" />
                  </div>
                )}
                {(() => {
                  // Apply the toolbar search to the left-panel folder
                  // list too — chat name typed in the search box
                  // narrows the chat list alongside filtering the
                  // messages view, and mail/onedrive/contacts folders
                  // filter the same way. Match case-insensitively on
                  // the full folder_path (so "vinay" matches
                  // "chats/Vinay Chauhan" and "/Inbox/Subfolder").
                  const q = debouncedSearch.toLowerCase();
                  const visibleFolders = q
                    ? folders.filter(f => f.path && matchesText(q, f.path, f.displayName))
                    : folders.filter(f => f.path);

                  // OneDrive is handled by its own dedicated branch
                  // above (OneDriveLeftPanel), so by this point the tab
                  // is mail / contacts / chats — a flat list works.

                  // Chats are flat conversation threads; mail / contacts
                  // get the Outlook-style nested tree (leaf names, system-
                  // folder icons, depth indent, collapsible subtrees).
                  const isChats = activeContentType === 'chats';
                  const rows: FolderRow[] = isChats
                    ? visibleFolders.map(folder => ({ folder, depth: 0, hasChildren: false }))
                    : buildFolderRows(visibleFolders, collapsedFolders, q.length > 0);

                  return (
                    <>
                      {rows.map(({ folder, depth, hasChildren }) => {
                        const collapsed = collapsedFolders.has(folder.path);
                        const folderActive = isChats ? selectedChatId === folder.chatId : selectedFolder === folder.path;
                        return (
                          <div
                            key={isChats ? folder.chatId ?? folder.path : folder.path}
                            className={`folder-item has-check ${folderActive && !archiveSelected ? 'active' : ''}`}
                            style={!isChats ? { paddingLeft: `${16 + depth * 15}px` } : undefined}
                          >
                            {!isChats && (hasChildren ? (
                              <button
                                type="button"
                                className={`folder-twisty${collapsed ? '' : ' folder-twisty--open'}`}
                                onClick={(e) => { e.stopPropagation(); toggleFolderCollapse(folder.path); }}
                                aria-label={collapsed ? 'Expand folder' : 'Collapse folder'}
                                title={collapsed ? 'Expand' : 'Collapse'}
                              >
                                <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6" /></svg>
                              </button>
                            ) : (
                              <span className="folder-twisty folder-twisty--leaf" aria-hidden="true" />
                            ))}
                            {isChats ? (
                              <input
                                type="checkbox"
                                className="folder-check"
                                checked={!!folder.chatId && threadChatId === folder.chatId}
                                disabled={!folder.chatId}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => selectThread(e.target.checked ? folder.chatId ?? null : null)}
                                title="Select this thread for export"
                              />
                            ) : (
                              <input
                                type="checkbox"
                                className="folder-check"
                                {...folderCheckbox(archiveSelected ? inactiveFolder : checkFolder(folder.path),
                                  'Select every item in this folder')}
                                onClick={(e) => e.stopPropagation()}
                                onChange={() => handleGenericFolderCheck(folder.path)}
                              />
                            )}
                            <button
                              className="folder-name-btn"
                              onClick={() => {
                                // Chats: opening a thread out of a set of
                                // search hits shows the WHOLE
                                // conversation, not just the matching
                                // messages (Teams/Slack behaviour). This
                                // used to clear the search box outright,
                                // which ALSO reset the filtered thread
                                // list in this rail — so the user lost
                                // their place after every single result
                                // (QA TMV-011). Narrow the scope instead
                                // of destroying the query: the rail stays
                                // filtered, the thread opens in full, and
                                // typing in the box re-arms it.
                                if (activeContentType === 'chats') {
                                  search.openConversation();
                                }
                                setArchiveSelected(false);
                                patchSearchParams(isChats && folder.chatId
                                  ? { chatId: folder.chatId, folder: null }
                                  : { folder: folder.path, chatId: null });
                              }}
                              title={folder.path}
                            >
                              {!isChats && (
                                <span className="folder-glyph"><FolderGlyph path={folder.path} tab={activeContentType} /></span>
                              )}
                              <span className="folder-name">{isChats ? folder.displayName || folder.path : folderLabel(folder.path)}</span>
                              {folder.count > 0 && <span className="folder-count">{folder.count}</span>}
                            </button>
                          </div>
                        );
                      })}
                      {folderFailure || (!foldersLoading && visibleFolders.length === 0 && (
                        <div className="folder-empty"><p>{isChats
                          ? (q ? 'No matching conversations' : 'No conversations at this recovery point.')
                          : (q ? 'No matching folders' : 'No folders found')}</p></div>
                      ))}
                    </>
                  );
                })()}
                {foldersLoadingMore && (
                  <div className="folder-loading"><div className="spinner-sm" /></div>
                )}
                {!foldersLoadingMore && !foldersHasMore && folders.length > 50 && (
                  <div className="folder-empty"><p style={{ fontSize: 11, color: '#94a3b8', margin: 0 }}>End of list</p></div>
                )}
                {/* Online Archive — a folder section below the primary
                        folders (AFI convention). Shows only on Mail/Contacts
                        when the resource has an archive backup; the item fetch
                        reroutes to the archive child's snapshot, filtered to
                        this tab's kind. "All items" shows the flat union; each
                        archive folder below preserves the RETAINED nested
                        hierarchy (full path, indented by depth). */}
                {(activeContentType === 'mail' || activeContentType === 'contacts')
                  && contentSnapshots?.byContent?.archive
                  && archiveTree.length > 0 && (
                    <>
                      <div className="folder-section-label">Online Archive</div>
                      <button
                        className={`folder-item archive-folder-item ${archiveSelected && archiveFolder === null ? 'active' : ''}`}
                        onClick={() => { setArchiveSelected(true); setArchiveFolder(null); }}
                        title="All Exchange Online Archive items"
                      >
                        <svg className="archive-folder-icon" viewBox="0 0 24 24" fill="none"
                          stroke="currentColor" strokeWidth="2" strokeLinecap="round"
                          strokeLinejoin="round" aria-hidden="true">
                          <rect x="3" y="4" width="18" height="4" rx="1" />
                          <path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8" />
                          <path d="M10 12h4" />
                        </svg>
                        <span className="folder-name">All items</span>
                      </button>
                      {archiveTree.map(f => {
                        const depth = f.path.split('/').length - 1;
                        return (
                          <div
                            key={f.path}
                            className={`folder-item archive-folder-item has-check ${archiveSelected && archiveFolder === f.path ? 'active' : ''}`}
                            style={{ paddingLeft: `${20 + depth * 16}px` }}
                          >
                            {/* Checkbox = pick this whole folder for export/
                                  recover (folder-level PST). Independent of the
                                  name button, which only navigates to view the
                                  folder's items so individual items can be
                                  ticked (item-level PST). */}
                            <input
                              type="checkbox"
                              className="folder-check"
                              {...folderCheckbox(archiveSelected ? checkFolder(f.path) : inactiveFolder,
                                'Select every item in this archive folder')}
                              onClick={(e) => e.stopPropagation()}
                              onChange={() => handleArchiveFolderCheck(f.path)}
                            />
                            <button
                              className="folder-name-btn"
                              onClick={() => { setArchiveSelected(true); setArchiveFolder(f.path); }}
                              title={f.path || 'Items backed up without a folder'}
                            >
                              <svg className="archive-folder-icon" viewBox="0 0 24 24" fill="none"
                                stroke="currentColor" strokeWidth="2" strokeLinecap="round"
                                strokeLinejoin="round" aria-hidden="true">
                                <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                              </svg>
                              <span className="folder-name">{folderLabel(f.path)}</span>
                              {f.count > 0 && <span className="folder-count">{f.count}</span>}
                            </button>
                          </div>
                        );
                      })}
                    </>
                  )}
              </div>
            </div>

            {/* Middle Panel: Item List */}
            <div className="panel-middle">
              {(() => {
                const chat = activeContentType === 'chats';
                const chatWhole = chat && !!selectedChatId && threadChatId === selectedChatId;
                const viewFolder = archiveSelected ? archiveFolder : selectedFolder;
                const namedFolder = !chat && !!viewFolder && viewFolder !== 'all';
                // A filtered result, legacy chat path, or incomplete folder
                // list cannot safely stand in for a whole backup.
                const loadedOnly = !!itemSearch || (chat ? !selectedChatId
                  : !namedFolder && (archiveSelected || foldersLoading || foldersHasMore || folderLoadFailed));
                const wholeFolder = namedFolder && isCovered(viewFolder, tickedFolders) && folderExcludedIds.size === 0;
                const allFolders = !chat && !loadedOnly && !namedFolder && tickedFolders.size > 0
                  && selectionScope.count === itemCount && folderExcludedIds.size === 0
                  && folders.every(f => !f.path || isCovered(f.path, tickedFolders));
                const { checked: covered, partial } = pageCoverage(recoveryItems, selectedItems,
                  loadedOnly ? recoveryItems.length : itemCount, chatWhole || wholeFolder || allFolders);
                const actionLabel = loadedOnly ? 'Select loaded items'
                  : chat ? 'Select entire conversation' : namedFolder ? 'Select entire folder' : 'Select all items';
                // Of the selection, how much is in the open folder: the rest was picked in other folders.
                const inView = (id: string) => knownFolders.get(id) === viewFolder;
                const hereCount = itemSearch || chatWhole || !viewFolder || viewFolder === 'all' ? undefined
                  : isCovered(viewFolder, tickedFolders) ? itemCount - selectionScope.excludedItemIds.filter(inView).length
                  : [...selectedItems].filter(inView).length;
                return (
                  <div className="item-list-header">
                    <label className="select-all-wrap" title={actionLabel}>
                      <input
                        type="checkbox"
                        checked={covered}
                        ref={(el) => { if (el) el.indeterminate = partial; }}
                        aria-label={actionLabel}
                        disabled={itemsLoading || (!recoveryItems.length && !covered)}
                        onChange={() => {
                          const want = !(covered || partial);
                          if (chatWhole || (chat && !loadedOnly)) {
                            selectThread(want ? selectedChatId : null);
                          } else if (loadedOnly) {
                            selectLoaded(want);
                          } else if (namedFolder) {
                            if (want !== tickedFolders.has(viewFolder)) {
                              if (archiveSelected) handleArchiveFolderCheck(viewFolder);
                              else handleGenericFolderCheck(viewFolder);
                            } else {
                              selectLoaded(want);
                            }
                          } else {
                            selectLoaded(want);
                            for (const folder of folders) {
                              if (folder.path && want !== genericFolderSelected.has(folder.path)) {
                                handleGenericFolderCheck(folder.path);
                              }
                            }
                          }
                        }}
                      />
                    </label>
                    {/* "Showing 0 of 0" is what an EMPTY folder looks
                            like, and the header rendered it for the whole
                            ~8 s the page spends resolving resource →
                            snapshots → folders → items — so a slow load was
                            indistinguishable from "this backup has nothing
                            in it", including while a search was mid-flight
                            (QA TMV-012, TMV-024). Say "Loading…" while it is
                            loading, and use one locale-aware formatter for
                            every number here. */}
                    <span className="item-count">
                      {itemsLoading
                        ? 'Loading…'
                        : selectionLabel({ selected: chatWhole ? itemCount : selectionScope.count, total: itemCount, here: hereCount, pending: selectionPending })
                          ?? `Showing ${recoveryItems.length.toLocaleString()} of ${itemCount.toLocaleString()}`}
                    </span>
                    {/* Pagination replaced by infinite scroll — scroll the
                            list past 60% to auto-load the next page. */}
                  </div>
                );
              })()}

              <div className="item-list" ref={itemListRef} onScroll={handleItemListScroll}>
                {/* Chats load older messages ABOVE the visible list when
                        the user scrolls up. Loader is sticky-positioned at
                        the top of the scroll viewport (not flow) so the
                        scroll-anchor math in the page-append effect doesn't
                        need to compensate for the loader appearing/dis-
                        appearing — there's no layout shift. */}
                {activeContentType === 'chats' && pageRetry}
                {activeContentType === 'chats' && loadingMore && (
                  <div
                    className="item-list-loading-more item-list-loading-more--sticky"
                  >
                    <div className="spinner-sm" />
                    <span>Loading older messages…</span>
                  </div>
                )}
                {activeContentType === 'chats' && !itemsLoading && !loadingMore && !hasMore && recoveryItems.length > 0 && (
                  <div className="item-list-end">Start of conversation</div>
                )}
                {itemsLoading ? (
                  <LoadingState message="Loading items..." />
                ) : loadFailure ? loadFailure : recoveryItems.length === 0 ? (
                  <div className="empty-state" role="status"><p>{emptyMessage()}</p></div>
                ) : (
                  (() => {
                    // Item-level types still flow through (server returns
                    // EMAIL / TEAMS_CHAT_MESSAGE / etc.) — pick the right
                    // row component from the active tab.
                    const CHAT_TYPES = new Set(['TEAMS_CHAT_MESSAGE', 'TEAMS_MESSAGE', 'TEAMS_MESSAGE_REPLY']);
                    const isChatContentType = activeContentType === 'chats';
                    // Archive rows render like mail — once enriched they ARE
                    // email JSON; before that EmailItemRow shows the kind +
                    // a "processing" pill.
                    const isEmailType = activeContentType === 'mail' || activeContentType === 'archive';
                    const isContactsContentType = activeContentType === 'contacts';
                    return recoveryItems.map(item => {
                      const isChatItem = isChatContentType || CHAT_TYPES.has(item.itemType || '');
                      const isEmailItem = isEmailType || item.itemType === 'EMAIL' || item.itemType === 'ARCHIVE_ITEM';
                      const isContactItem = isContactsContentType || item.itemType === 'USER_CONTACT' || item.itemType === 'CONTACT';
                      return isChatItem ? (
                        <ChatItemRow
                          key={item.id}
                          item={item}
                          selected={selectedItem?.id === item.id}
                          checked={selectedItems.has(item.id)}
                          onSelect={() => handleItemSelect(item)}
                          onCheck={(e) => { e.stopPropagation(); toggleSelectItem(item.id); }}
                        />
                      ) : isEmailItem ? (
                        <EmailItemRow
                          key={item.id}
                          item={item}
                          selected={selectedItem?.id === item.id}
                          checked={selectedItems.has(item.id)}
                          onSelect={() => handleItemSelect(item)}
                          onCheck={(e) => { e.stopPropagation(); toggleSelectItem(item.id); }}
                        />
                      ) : isContactItem ? (
                        <ContactItemRow
                          key={item.id}
                          item={item}
                          selected={selectedItem?.id === item.id}
                          checked={selectedItems.has(item.id)}
                          onSelect={() => handleItemSelect(item)}
                          onCheck={(e) => { e.stopPropagation(); toggleSelectItem(item.id); }}
                        />
                      ) : (
                        <div
                          key={item.id}
                          className={`item-row ${selectedItem?.id === item.id ? 'selected' : ''}`}
                          onClick={() => handleItemSelect(item)}
                        >
                          <input
                            type="checkbox"
                            checked={selectedItems.has(item.id)}
                            onChange={() => toggleSelectItem(item.id)}
                            onClick={(e) => e.stopPropagation()}
                          />
                          <div className="item-content">
                            <div className="item-subject">{item.subject || item.name}</div>
                            <div className="item-preview">{item.preview || ''}</div>
                          </div>
                          <div className="item-date">
                            {item.date ? fmtLocalDate(item.date, { month: 'short', day: 'numeric' }) : ''}
                          </div>
                        </div>
                      );
                    });
                  })()
                )}
                {/* Bottom indicator — only for non-chat tabs, where new
                        pages append below the visible list. Chats render
                        their indicator at the top (above this block). */}
                {activeContentType !== 'chats' && pageRetry}
                {activeContentType !== 'chats' && loadingMore && (
                  <div className="item-list-loading-more">
                    <div className="spinner-sm" />
                    <span>Loading more…</span>
                  </div>
                )}
                {/* End-of-list marker when the scroll can't advance but
                        the visible count trails the total — happens when
                        the server caps page count. Lets the user know we
                        hit the end rather than looking like a stuck load. */}
                {activeContentType !== 'chats' && !itemsLoading && !loadingMore && !hasMore && recoveryItems.length > 0 && recoveryItems.length < itemCount && (
                  <div className="item-list-end">End of list</div>
                )}
              </div>
            </div>
          </>;
        }

        if (activeContentType === 'calendar') {
          return (
            /* Calendar Month View — replaces folder tree + item list */
            <div className="panel-calendar">
              {itemsLoading ? (
                <LoadingState message="Loading events..." />
              ) : (
                <CalendarMonthView
                  // Keyed on the snapshot so switching account (or
                  // snapshot version) REMOUNTS the calendar. Without
                  // this the component stayed mounted across account
                  // clicks — itemsLoading is forced false for the
                  // calendar tab, so nothing unmounted it — and kept
                  // the previous account's events, per-calendar filter
                  // set and month position on screen while the new
                  // account's events loaded.
                  key={selectedSnapshotId}
                  snapshotId={selectedSnapshotId}
                  selectedItems={selectedItems}
                  onItemCheck={toggleSelectItem}
                  onFilteredScopeChange={setCalendarScope}
                  onCalendarFilterChange={setSelectedCalendarPaths}
                  onFilterActiveChange={setCalendarFilterActive}
                />
              )}
            </div>
          );
        }
        if (activeContentType === 'onedrive') {
          return renderOneDrivePanel();
        }
        function renderOneDrivePanel() {
          const loadedOnly = oneDriveView === 'recent' || !!itemSearch;
          const folder = !selectedFolder || selectedFolder === 'all' ? '/' : selectedFolder;
          const driveCoverage = pageCoverage(recoveryItems, selectedItems,
            loadedOnly ? recoveryItems.length : itemCount,
            !loadedOnly && !folderExcludedIds.size && isCovered(folder, oneDriveFolderSelected));
          function oneDriveCountLabel() {
            if (itemsLoading) return 'Loading…';
            if (oneDriveView === 'recent') {
              // Recent is a bounded window, not the whole drive total.
              return recoveryItems.length ? `${recoveryItems.length.toLocaleString()} most recently modified` : '';
            }
            return itemCount ? `${itemCount.toLocaleString()} items` : '';
          }

          return (
            /* OneDrive Drive-style view — left rail (My Drive tree /
                Recent) + full-width file table. No right preview panel. */
            <>
              <div className="panel-left od-panel-left">
                {folderFailure}
                <OneDriveLeftPanel
                  view={oneDriveView}
                  setView={(v) => {
                    // View toggle pushes a new history entry so
                    // back/forward walks through My Drive ↔ Recent.
                    // Recent drops the folder filter entirely;
                    // My Drive resets to root.
                    patchSearchParams(
                      v === 'recent'
                        ? { view: 'recent', folder: null }
                        : { view: 'my-drive', folder: '/' }
                    );
                  }}
                />
              </div>
              <div className="panel-middle od-panel-middle">
                <div className="od-main-header">
                  {/* Clickable path, same shape (and the same
                            already-themed classes) as the SharePoint
                            content breadcrumb above. Browsing into
                            /Documents/_Archive used to print the path as
                            dead text with no way back short of
                            re-clicking a root entry in the sidebar, so
                            deep trees were a dead end (QA TMV-015). Each
                            segment navigates to its own prefix, and
                            because it goes through patchSearchParams the
                            browser Back button walks the same trail. */}
                  <span className="od-breadcrumb">
                    {oneDriveView === 'recent' ? 'Recent' : (() => {
                      const parts = (selectedFolder === 'all' || selectedFolder === '/' || !selectedFolder)
                        ? []
                        : selectedFolder.split('/').filter(Boolean);
                      return (
                        <>
                          <button
                            type="button"
                            className="od-breadcrumb-link"
                            onClick={() => patchSearchParams({ view: 'my-drive', folder: '/' })}
                            disabled={parts.length === 0}
                          >My Drive</button>
                          {parts.map((seg, i) => {
                            const prefix = '/' + parts.slice(0, i + 1).join('/');
                            const isLast = i === parts.length - 1;
                            return (
                              <span key={prefix}>
                                <span className="od-breadcrumb-sep"> / </span>
                                <button
                                  type="button"
                                  className="od-breadcrumb-link"
                                  onClick={() => patchSearchParams({ view: 'my-drive', folder: prefix })}
                                  disabled={isLast}
                                  title={prefix}
                                >{seg}</button>
                              </span>
                            );
                          })}
                        </>
                      );
                    })()}
                  </span>
                  <span className="od-count">
                    {oneDriveCountLabel()}
                  </span>
                </div>
                {itemsLoading ? (
                  <LoadingState message="Loading files..." />
                ) : loadFailure || (
                  <div
                    className="item-list od-list"
                    ref={itemListRef}
                    onScroll={handleItemListScroll}
                  >
                    <OneDriveTable
                      emptyLabel={itemSearch ? `No files match “${itemSearch}”`
                        : oneDriveView === 'recent' ? 'No recent files at this recovery point.'
                        : foldersLoading ? 'Loading folders…' : folderLoadFailed ? 'Folder contents unavailable.'
                        : 'This folder is empty at this recovery point.'}
                      items={recoveryItems}
                      folders={folders}
                      view={oneDriveView}
                      selectedFolder={selectedFolder}
                      onOpenFolder={(p) => { patchSearchParams({ view: 'my-drive', folder: p }); }}
                      selectedItems={selectedItems}
                      onToggleItem={toggleSelectItem}
                      onSelectAll={(checked) => {
                        if (loadedOnly || checked === oneDriveFolderSelected.has(folder)) selectLoaded(checked);
                        else handleOneDriveFolderCheck(folder);
                      }}
                      selectLabel={loadedOnly ? 'Select loaded files' : 'Select entire folder'}
                      allChecked={driveCoverage.checked}
                      allIndeterminate={driveCoverage.partial}
                      onFolderCheck={handleOneDriveFolderCheck}
                      folderBusy={NO_FOLDERS}
                      checkFolder={checkFolder}
                      snapshotId={selectedSnapshotId}
                      sort={oneDriveSort}
                      onSortChange={setOneDriveSort}
                    />
                    {pageRetry}
                    {loadingMore && (
                      <div className="item-list-loading-more">
                        <div className="spinner-sm" />
                        <span>Loading more…</span>
                      </div>
                    )}
                    {!loadingMore && !hasMore && recoveryItems.length > 0 && recoveryItems.length < itemCount && (
                      <div className="item-list-end">End of list</div>
                    )}
                  </div>
                )}
              </div>
            </>
          );
        }

        return renderFolderItemsPanel();
      }

      return <>
        {/* Content Type Tabs — fixed five (Mail / OneDrive / Contacts / Calendar / Chats).
                  Each tab shows its backed-up item count from the content-
                  snapshots resolver; tabs with no snapshot yet stay clickable
                  but render an empty state on click. */}
        <div className="content-type-tabs">
          {contentTypes
            .filter(type => {
              // Shared + room mailboxes are Exchange-only — no OneDrive
              // provisioning in M365, so hide the tab.
              const kind = selectedResource.kind;
              if (type === 'onedrive' && (kind === 'shared_mailbox' || kind === 'room_mailbox')) return false;
              return true;
            })
            .map(type => {
              const entry = contentSnapshots?.byContent[type] || null;
              const count = entry?.itemCount ?? 0;
              const hasBackup = !!entry;
              return (
                <button
                  key={type}
                  className={`content-tab ${activeContentType === type ? 'active' : ''}${hasBackup ? '' : ' content-tab-empty'}`}
                  onClick={() => {
                    // Tab switch — drop folder/view from URL so the
                    // new tab starts clean. patchSearchParams pushes
                    // a new history entry; the sync effect above
                    // then updates local state.
                    setArchiveSelected(false);
                    patchSearchParams({ tab: type, folder: null, view: null, chatId: null });
                  }}
                  title={hasBackup ? `${count.toLocaleString()} item${count === 1 ? '' : 's'} backed up` : 'No backup yet'}
                >
                  {CONTENT_TAB_LABELS[type]}
                  {hasBackup && <span className="content-tab-count">{count.toLocaleString()}</span>}
                </button>
              );
            })}
        </div>

        {/* Search / Download / Recover all live in the global
                  <RecoveryToolbar /> above — the old inline toolbar here
                  is gone so the affordances are shown exactly once per
                  resource view. */}

        {/* Three Panel Layout */}
        <div className={`three-panel-layout${activeContentType === 'calendar' ? ' cal-layout-mode' : ''}${activeContentType === 'onedrive' ? ' od-layout-mode' : ''}${activeContentType === 'mail' ? ' mail-layout-mode' : ''}`}>
          {renderContentPanels()}

          {/* Right Panel: Item Preview — hidden for Chats, Calendar, and
                    OneDrive. Calendar shows events in the month view; chats
                    render inline in the middle panel; OneDrive uses the full
                    width for its Drive-style table. */}
          {!snapshotsLoading && !resolverFailed && !missingTab && !['chats', 'calendar', 'onedrive'].includes(activeContentType) && (
            <div className="panel-right">
              {selectedItem
                ? <ItemPreview item={selectedItem} />
                : <div className="empty-preview"><p>Select an item to preview</p></div>
              }
            </div>
          )}
        </div>
      </>;
    }

    return (
      <>
        {/* Header */}
        <div className="recovery-header">
          <div className="header-left">
            <div className="resource-avatar">{getInitials(selectedResource.name)}</div>
            <div className="resource-info">
              <div className="resource-name">{selectedResource.name}</div>
              {selectedResource.email && <div className="resource-email">{selectedResource.email}</div>}
            </div>
            {selectedResource.last_backup_at && (
              <div className="last-backup-info">
                <span className="label">Last backup:</span>
                <span className="value">
                  {fmtLocalDate(selectedResource.last_backup_at, { month: 'short', day: 'numeric', year: 'numeric' })}, {fmtLocalTime(selectedResource.last_backup_at, { hour: 'numeric', minute: '2-digit', hour12: true })}
                </span>
              </div>
            )}
          </div>

          <div className="header-stats">
            {/* afi-style size panel: total + 1w/1m/1y deltas + 7-day sparkline
                      centered on today. All derived client-side from the `snapshots`
                      array already loaded for this resource. */}
            {/* Backend computes the rollup (sum of bytes_added
                      across the resource subtree's non-failed snapshots
                      = true on-disk footprint). FE just renders. */}
            <BackupSizeSummary
              resourceId={selectedResource.id}
            />

            {/* AFI-style "versions" = distinct backup attempts
                      (job_ids) across this identity's parent + Tier-2
                      child subtree. One "Backup now" click for a user
                      is ONE version, even though the worker fans it out
                      into per-surface snapshot rows internally. Falls
                      back to snapshotCount for older API responses that
                      pre-date versionCount (defensive — backend always
                      returns it now). */}
            <div className="snapshot-count">
              <div className="snapshot-count-num">
                {contentSnapshots?.versionCount
                  ?? contentSnapshots?.snapshotCount
                  ?? (snapshotsLoading ? '…' : 0)}
              </div>
              <div className="snapshot-count-label">
                version{(contentSnapshots?.versionCount ?? contentSnapshots?.snapshotCount ?? 0) === 1 ? '' : 's'}
              </div>
            </div>
          </div>
        </div>

        {/* Global Recovery toolbar — sits between the content
                  header (above) and the content-type tabs (below) so
                  every resource + content-type gets the same Version /
                  Download / Recover affordances. Search is shown only
                  for content types that actually search a list (mail,
                  onedrive, contacts, calendar, chats, site, team
                  channels, the 8 Entra Directory tabs, and Azure DB
                  configuration files). Other kinds — Power BI, Azure
                  VM, plain users/groups listings — don't have a list
                  to filter, so we hide the search instead of showing
                  a no-op input. */}
        {(() => {
          const kind = selectedResource.kind;
          // M365 user content types — tied to activeContentType.
          // Gate by resource kind too, because activeContentType
          // can linger as 'mail' / 'onedrive' etc. after the user
          // switches to a non-M365 resource. Without this, the
          // search would wrongly stay on for Azure DB's Database
          // and Schema tabs.
          const isAzureDb = kind === 'azure_sql' || kind === 'azure_postgresql' || kind === 'azure_postgresql_single';
          const rawTab = searchParams.get('tab') || '';
          const azureDbTab = (rawTab === 'database' || rawTab === 'schema') ? rawTab : 'configuration';
          const isAzureVm = kind === 'azure_vm';
          function shouldShowSearch() {
            const M365_SEARCH_TABS = new Set([
              'mail', 'onedrive', 'contacts', 'calendar', 'chats',
            ]);
            const isM365UserKind = [
              'user', 'entra_user', 'mailbox', 'shared_mailbox', 'room_mailbox',
            ].includes(kind);
            const showForM365 = isM365UserKind
              && M365_SEARCH_TABS.has(activeContentType as string);
            // Resource kinds whose entire UI supports search across
            // every inner tab (Site / Mail / Team Channels / the
            // 8 Entra Directory tabs).
            const KINDS_WITH_SEARCH = new Set([
              'sharepoint_site',
              'm365_group', 'entra_group', 'teams_channel',
              'entra_directory',
            ]);
            const showForKind = KINDS_WITH_SEARCH.has(kind);
            // Azure SQL + Postgres — only the Configuration tab
            // surfaces a searchable list (configuration files in
            // the left panel). Database and Schema don't, so hide
            // the search input there. AzureDbView syncs its tab to
            // ?tab=configuration|database|schema in the URL.
            const showForAzureDb = isAzureDb && azureDbTab === 'configuration';
            // Azure VM view manages its own per-tab layouts; the
            // global search doesn't apply anywhere inside it.
            return !isAzureVm && (showForM365 || showForKind || showForAzureDb);
          }
          const showSearch = shouldShowSearch();
          const searchPending = showSearch && search.draft.trim() !== search.applied;
          // Azure DB Configuration has a single implicit target
          // (the config JSON) — let Download work without the
          // user ticking anything. Same rationale for the VM
          // Virtual machine tab (single config blob).
          const vmTab = isAzureVm ? (rawTab || 'virtual_machine') : '';
          // VM Virtual-machine / Disks / NICs / Public-IPs all
          // have an implicit download target (the active row's
          // ARM JSON) so the user doesn't need to tick anything
          // in the left rail. Volumes needs an explicit file /
          // folder pick IN THE RIGHT PANE — the AzureVmView
          // reports that count here via onSelectionInfoChange.
          const vmVolumesHasPick = isAzureVm && vmTab === 'volumes'
            && (vmSelectionInfo?.count ?? 0) > 0;
          // Calendar tab: the sidebar's Event Type / Calendar
          // filters define a "soft" selection stored in
          // calendarScope. Keep the buttons enabled when a
          // filter has narrowed the view even if the user hasn't
          // ticked individual events — handleDownload /
          // handleRecover both apply that scope on click, so the
          // action still targets exactly what the grid is showing.
          //
          // `calendarFilterActive` is the load-bearing half.
          // 2026-08-11 (QA TMV-001): an UNTOUCHED sidebar reports
          // a scope of every event in the calendar, so this read
          // `count > 0` as consent and left Download AND Recover
          // live, aimed at all 5,418 events, with the counter
          // showing "0 selected" — a full-calendar restore one
          // click away from a user who had selected nothing. A
          // filter the user applied is a scoping gesture; the
          // default view is not.
          const calendarFilterScoped =
            activeContentType === 'calendar'
            && calendarFilterActive
            && calendarScope.count > 0;
          // Chat thread scope: when the user ticks a thread in
          // the left rail but hasn't clicked into any individual
          // messages, `threadPath` is set and `selectedItems` is
          // empty. The toolbar was leaving Download greyed out
          // in that state; handleDownload then forwards
          // threadPath to the chat-export modal, so a click
          // WOULD work if we let it through. Treat a ticked
          // thread as implicit selection so Download lights up.
          const chatThreadScoped =
            activeContentType === 'chats' && !!threadChatId;
          // Generic-folder scope: mail / contacts / site tabs let
          // the user tick an entire folder (e.g. `/Inbox`, or
          // `Contacts`) in the left rail. That selection lives in
          // `genericFolderSelected` — selectedItems only fills
          // after the async pagination walk, which leaves the
          // toolbar greyed out until the walk finishes and the
          // user gets a button that never lights up when the
          // backend returns zero rows. Treat any ticked folder as
          // implicit selection and pass folderPaths to the modal,
          // which forwards them to the backend folder_resolver.
          const genericFolderScoped =
            activeContentType !== 'chats' && genericFolderSelected.size > 0;
          // Online Archive folder checkboxes are their own selection set
          // (kept separate from nav) — a ticked archive folder is a valid
          // empty-item selection for folder-level export/recover.
          const archiveFolderScoped =
            archiveSelected && archiveFolderChecked.size > 0;
          const allowEmptyDownload =
            (isAzureDb && azureDbTab === 'configuration') ||
            (isAzureVm && vmTab !== 'volumes') ||
            vmVolumesHasPick ||
            calendarFilterScoped ||
            chatThreadScoped ||
            genericFolderScoped ||
            archiveFolderScoped;
          // Azure DB + VM Recover always rebuild the full resource,
          // so no checkbox selection is needed regardless of tab.
          // Chat Recover stays blocked by recoverNote below —
          // Graph has no app-only chat-post API, so enabling
          // thread scope there would just open a dead modal.
          const allowEmptyRecover =
            isAzureDb || isAzureVm || calendarFilterScoped || genericFolderScoped || archiveFolderScoped;
          return (
            <RecoveryToolbar
              // Tab-scoped, NOT the whole 110-snapshot list —
              // see tabSnapshots (QA TMV-002).
              snapshots={tabSnapshots}
              selectedSnapshotId={selectedSnapshotId}
              onSelectSnapshot={handleSelectVersion}
              onDownload={handleDownload}
              onRecover={handleRecover}
              // Mid folder-tick the size is partial: no count, actions wait (OneDrive
              // sends item ids only, so acting now would export part of the folder).
              selectedCount={selectionPending.length ? 0 : selectionScope.count}
              downloadError={inlineDownloadError || downloadError}
              downloadDisabled={invalidWorkspaceSelection || searchPending || !point || inlineDownloadRunning || selectionPending.length > 0}
              recoverDisabled={searchPending || !point || !!recoverNote || invalidWorkspaceSelection || selectionPending.length > 0}
              recoverNote={recoverNote}
              allowEmptyDownload={allowEmptyDownload}
              allowEmptyRecover={allowEmptyRecover}
              searchValue={showSearch ? search.draft : undefined}
              onSearchChange={showSearch ? search.edit : undefined}
              onSearchSubmit={showSearch ? search.submit : undefined}
              searchPlaceholder={isAzureDb ? 'Search configuration fields'
                : kind === 'entra_directory' ? 'Search directory records'
                : kind === 'sharepoint_site' ? 'Search this folder'
                : activeContentType === 'calendar' ? 'Search events'
                : activeContentType === 'chats' ? 'Search conversations and messages'
                : archiveSelected ? 'Search archive' : 'Search this view'}
            />
          );
        })()}

        <RecoverySearch.Provider value={itemSearch}>{renderResourceContent()}</RecoverySearch.Provider>
      </>
    );
  }

  return (
    <>
      <div className="recovery-page">
      {/* Two-panel layout: Resource list + Recovery content */}
      <div className="recovery-layout">
        {/* Left Panel: Resource List */}
        <div className="resource-list-panel">
          <div className="resource-list-header">
            <h3>Backed up resources</h3>
            {tenantId && <RestoreHistory key={tenantId} tenantId={tenantId} />}
            <div className="resource-search-row">
            <input
              type="text"
              placeholder="Search resources..."
              aria-label="Search resources by name or email"
              className="resource-search-input"
              value={resourceSearch}
              onChange={(e) => setResourceSearch(e.target.value)}
            />
              <div className="kind-filter-wrap">
                <button
                  className={`kind-filter-btn${kindFilter ? ' active' : ''}`}
                  onClick={() => setShowKindFilter(v => !v)}
                  title="Filter by type"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{width:14,height:14}}>
                    <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>
                  </svg>
                  {kindFilter ? getKindLabel(kindFilter) : 'Filter'}
                </button>
                {showKindFilter && (
                  <div className="kind-filter-dropdown">
                    <button className={`kind-filter-option${!kindFilter ? ' selected' : ''}`} onClick={() => { setKindFilter(''); setShowKindFilter(false); }}>All types</button>
                    {Array.from(new Set(resources.map(r => r.kind))).sort().map(k => (
                      <button key={k} className={`kind-filter-option${kindFilter === k ? ' selected' : ''}`} onClick={() => { setKindFilter(k); setShowKindFilter(false); }}>
                        {getKindLabel(k)}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
          {/* No aria-busy here: it would mute the live regions inside. */}
          <div className="resource-list" ref={resourceListRef}>
            {/* Page-1 status (searching / failed), pinned to the top. The
                live region stays mounted so its text changes are announced. */}
            <div
              role="status"
              className={resourcesReq.page === 1 && (resourcesFetching || resourcesError)
                ? 'item-list-loading-more item-list-loading-more--sticky' : undefined}
            >
              {resourcesReq.page === 1 && (resourcesFetching ? (
                <>
                  <div className="spinner-sm" />
                  <span>{resourcesReq.q ? 'Searching…' : 'Loading…'}</span>
                </>
              ) : resourcesError && (
                <>
                  <span>Couldn't load resources.</span>
                  <button type="button" className="kind-filter-btn" style={{ display: 'inline-flex' }}
                    onClick={() => setResourcesReq(r => ({ ...r }))}>
                    Retry
                  </button>
                </>
              ))}
            </div>
            {(() => {
              // Group by identity (email preferred, fallback to name). Kind filter
              // has already been applied upstream, so identities with no matching
              // surface simply won't appear here.
              const byIdentity = new Map<string, typeof filteredResources>();
              const identityKey = (r: typeof filteredResources[number]) =>
                (r.email || r.name || r.id).toLowerCase().trim();
              for (const r of filteredResources) {
                const k = identityKey(r);
                const list = byIdentity.get(k) || [];
                list.push(r);
                byIdentity.set(k, list);
              }
              // Stable order: by primary (first) resource's display name.
              // The deep-linked (pinned) resource's group goes first.
              const unpinned = (g: typeof filteredResources) => (g.some(r => r.id === pinnedResourceId) ? 0 : 1);
              const identityGroups = Array.from(byIdentity.entries()).sort(
                (a, b) => unpinned(a[1]) - unpinned(b[1]) || (a[1][0].name || '').localeCompare(b[1][0].name || ''),
              );

              const toggle = (k: string) => setExpandedIdentities(prev => toggleSelection(prev, k));

              // AFI-style identity flattening. A single user identity
              // (Amit Mishra) is materialised in the DB as one ENTRA_USER
              // parent + N Tier-2 children (USER_MAIL, USER_ONEDRIVE,
              // USER_CHATS, USER_CONTACTS, USER_CALENDAR) plus any legacy
              // Tier-1 surfaces. Previously the left panel exposed all
              // of that as a "3 surfaces · 7 snapshots" dropdown — which
              // is engineering-internal detail, not what a backup admin
              // thinks about. AFI shows ONE row per user; clicking it
              // drives the right panel via the parent resource, and the
              // /content-snapshots endpoint already resolves through
              // Tier-2 children so each content tab (Mail / OneDrive /
              // Chats / Contacts / Calendar) loads the right surface's
              // data automatically.
              //
              // Identity surfaces (treated as one logical user). When
              // an identity has only these, we collapse to a flat row
              // and auto-select the best parent on click. Non-user
              // groups (M365 Group with Site + Teams + Mail surfaces)
              // stay multi-row because each surface really is its own
              // thing.
              const USER_SURFACE_KINDS = new Set([
                'entra_user', 'user',
                'onedrive', 'mailbox', 'shared_mailbox', 'room_mailbox',
                'user_mail', 'user_onedrive', 'user_chats',
                'user_contacts', 'user_calendar',
              ]);
              // Mailbox kinds BEFORE entra_user: shared/room mailboxes
              // exist as email-siblings of a bare ENTRA_USER identity
              // row (not as its Tier-2 children), so an entra_user-first
              // preference selected the 5KB identity surface and hid the
              // real mailbox (dba_requests: 79MB SHARED_MAILBOX was
              // unreachable behind the collapsed row, 2026-07-14). Real
              // licensed users never carry a sibling mailbox row in
              // with-backups — their mail is a Tier-2 child — so this
              // reorder only affects shared/room mailbox identities.
              const PRIMARY_PREFERENCE = [
                'mailbox', 'shared_mailbox', 'room_mailbox',
                'entra_user', 'user', 'onedrive',
              ];
              const pickPrimary = (g: typeof filteredResources) => {
                for (const k of PRIMARY_PREFERENCE) {
                  const hit = g.find(r => r.kind === k);
                  if (hit) return hit;
                }
                return g[0];
              };
              const lastBackupOf = (g: typeof filteredResources): string | undefined => {
                let max: string | undefined;
                for (const r of g) {
                  if (!r.last_backup_at) continue;
                  if (!max || r.last_backup_at > max) max = r.last_backup_at;
                }
                return max;
              };

              return identityGroups.map(([key, group]) => {
                const isUserIdentity = group.every(r => USER_SURFACE_KINDS.has(r.kind));
                const primary = isUserIdentity ? pickPrimary(group) : group[0];
                const selectedInGroup = group.some(r => selectedResource?.id === r.id);
                const isSelected = selectedInGroup;
                const lastBackup = lastBackupOf(group);

                // User identity (single click → primary surface drives
                // right panel; content tabs auto-resolve via the
                // parent's children). The number of versions / total
                // size all show in the right-panel header, NOT here —
                // mixing a per-surface count into a row that represents
                // the whole user was the source of the confusion.
                if (isUserIdentity) {
                  return (
                    <button
                      key={key}
                      className={`resource-list-item ${isSelected ? 'selected' : ''}`}
                      onClick={() => handleResourceSelect(primary)}
                    >
                      <div className="resource-avatar-sm">{getInitials(primary.name)}</div>
                      <div className="resource-list-info">
                        <div className="resource-list-name">{primary.name}</div>
                        {primary.email && <div className="resource-list-email">{primary.email}</div>}
                        <div className="resource-list-meta">
                          <span className="resource-kind-pill">{getKindLabel(primary.kind)}</span>
                          {lastBackup && (
                            <span>Last backup: {fmtLocalDate(lastBackup, { month: 'short', day: 'numeric' })}</span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                }

                // Non-user single-surface identity: plain row.
                if (group.length === 1) {
                  return (
                    <button
                      key={key}
                      className={`resource-list-item ${selectedResource?.id === primary.id ? 'selected' : ''}`}
                      onClick={() => handleResourceSelect(primary)}
                    >
                      <div className="resource-avatar-sm">{getInitials(primary.name)}</div>
                      <div className="resource-list-info">
                        <div className="resource-list-name">{primary.name}</div>
                        {primary.email && <div className="resource-list-email">{primary.email}</div>}
                        <div className="resource-list-meta">
                          <span className="resource-kind-pill">{getKindLabel(primary.kind)}</span>
                          {lastBackup && (
                            <span>Last backup: {fmtLocalDate(lastBackup, { month: 'short', day: 'numeric' })}</span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                }

                // Non-user multi-surface identity (M365 Group with Site
                // + Channels + Mail, etc.). These really ARE multiple
                // distinct things, so keep the expandable layout — but
                // drop the per-surface snapshot count from the meta
                // line, which was the same source of confusion. Show
                // "X surfaces · Last backup" instead.
                const isExpanded = expandedIdentities.has(key) || selectedInGroup;
                return (
                  <div key={key} className={`identity-group${selectedInGroup ? ' has-selection' : ''}`}>
                    <button
                      className={`resource-list-item identity-header${isExpanded ? ' expanded' : ''}`}
                      onClick={() => toggle(key)}
                      aria-expanded={isExpanded}
                    >
                      <div className="resource-avatar-sm">{getInitials(primary.name)}</div>
                      <div className="resource-list-info">
                        <div className="resource-list-name">{primary.name}</div>
                        {primary.email && <div className="resource-list-email">{primary.email}</div>}
                        <div className="resource-list-meta">
                          <span>{group.length} surfaces</span>
                          {lastBackup && (
                            <>
                              <span>·</span>
                              <span>Last backup: {fmtLocalDate(lastBackup, { month: 'short', day: 'numeric' })}</span>
                            </>
                          )}
                        </div>
                      </div>
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                           style={{ width: 14, height: 14, flexShrink: 0,
                                    transform: isExpanded ? 'rotate(180deg)' : 'none',
                                    transition: 'transform 120ms ease' }}>
                        <polyline points="6 9 12 15 18 9" />
                      </svg>
                    </button>
                    {isExpanded && (
                      <div className="identity-surfaces">
                        {group.map(surface => (
                          <button
                            key={surface.id}
                            className={`resource-list-item surface-item${selectedResource?.id === surface.id ? ' selected' : ''}`}
                            onClick={() => handleResourceSelect(surface)}
                          >
                            <div className="surface-indent" aria-hidden />
                            <div className="resource-list-info">
                              <div className="resource-list-meta">
                                <span className="resource-kind-pill">{getKindLabel(surface.kind)}</span>
                              </div>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              });
            })()}
            {filteredResources.length === 0 && !resourcesFetching && !resourcesError && (
              <div className="empty-resource-list" role="status">
                <p>
                  {resources.length === 0 && resourcesQuery
                    ? `No resources match "${resourcesQuery}"`
                    : 'No matching resources'}
                </p>
              </div>
            )}
            {/* Footer + infinite-scroll sentinel. Polite live region so
                "Loading more" / errors are announced; the buttons are the
                keyboard / no-IntersectionObserver fallback. */}
            {/* One button for Load more / Loading more / Retry, so keyboard
                focus stays on it while the page loads. */}
            <div ref={resourceSentinelRef} aria-live="polite">
              {(moreFetching || moreError || (!resourcesFetching && !resourcesError && resourcesNextPage !== null)) && (
                <div className="item-list-loading-more">
                  {moreFetching && <div className="spinner-sm" />}
                  {moreError && <span>Couldn't load more resources.</span>}
                  <button type="button" className="kind-filter-btn" style={{ display: 'inline-flex' }}
                    aria-disabled={moreFetching}
                    onClick={() => {
                      if (moreFetching) return;
                      loadMoreClickedRef.current = true;
                      setResourcesReq(r => (moreError || resourcesNextPage === null
                        ? { ...r } : { page: resourcesNextPage, q: resourcesQuery }));
                    }}>
                    {moreFetching ? 'Loading more…' : moreError ? 'Retry' : 'Load more'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Panel: Recovery Content */}
        <div className="recovery-content-panel">
          {!selectedResource ? (
            <div className="empty-selection">
              <p>Select a resource to browse backups</p>
            </div>
          ) : renderResourceRecovery(selectedResource)}
        </div>
      </div>
      </div>
      {(() => {
        // Modal routing for M365 Group / Entra Group / Teams Channel:
        // the GroupTeamsView has three content surfaces (Site / Mail /
        // Channels) that each need a completely different modal UX —
        // file-family for Site, chat for Channels, mailbox for Mail.
        // We don't actually mutate the resource row; we override what
        // the modals see for `resourceKind` and `contentType` so their
        // existing type-based branches fire correctly.
        //
        // SharePoint Site tab     → resourceKind='sharepoint_site'
        //                          (kicks into the file-family branch)
        // Teams Channels tab      → contentType='chats'
        //                          (triggers the chat-export code path
        //                           identical to the users' Chats tab)
        // Group Mail tab          → resourceKind='mailbox'
        //                          (re-uses the users' mail modal UX
        //                           so the target-picker + mailbox flow
        //                           behaves identically)
        const isGroupLike = !!selectedResource && [
          'm365_group', 'entra_group', 'teams_channel',
        ].includes(selectedResource.kind);
        const effectiveResourceKind =
          isGroupLike && groupTeamsTab === 'site' ? 'sharepoint_site'
          : isGroupLike && groupTeamsTab === 'mail' ? 'mailbox'
          : selectedResource?.kind;
        const effectiveContentType: ContentTab =
          selectedResource?.kind === 'power_bi' ? 'onedrive'
          : isGroupLike && groupTeamsTab === 'channels' ? 'chats'
          : isGroupLike && groupTeamsTab === 'mail' ? 'mail'
          : (activeContentType as ContentTab);
        // Chat restore is a Microsoft platform limit, not a TMvault
        // limit — neither /chats/{id}/messages nor
        // /teams/{id}/channels/{id}/messages accept an app-only
        // token. Surface that clearly in the modal AND grey out the
        // toolbar Recover button so the user can't even open the
        // modal (which would just show the unsupported screen).
        const isChatRestoreUnsupported = effectiveContentType === 'chats';
        // Opening a modal must never turn a filter into explicit ticks.
        // Otherwise, cancelling it and refining the search retains old IDs.
        const useCalendarFilter = activeContentType === 'calendar' && !selectedItems.size
          && calendarFilterActive && !calendarScope.error;
        const calendarFolderScope = useCalendarFilter && calendarScope.folderPaths.length
          ? calendarScope.folderPaths : null;
        const explicitIds = useCalendarFilter ? calendarScope.itemIds
          : isTaskKind(selectedResource?.kind) ? taskSelection(taskRows, selectedItems) : Array.from(selectedItems);
        // Un-ticked rows inside ticked folders, minus anything currently
        // ticked (a later select-all / folder re-tick wins over an old
        // un-tick — the resolver subtracts exclusions from the union, so
        // an id in both lists would be dropped).
        const folderExclusions = selectionScope.excludedItemIds.filter(id => !selectedItems.has(id));
        if (!point) return null;
        const actionSnapshotIds = [point.id];
        let restoreFolderPaths: string[] | undefined;
        // Ids under a ticked folder travel as that folder's path, never one by one.
        if (siteFolderSelected.size > 0) restoreFolderPaths = selectionScope.folderPaths;
        else if (archiveSelected && archiveFolderChecked.size > 0) restoreFolderPaths = selectionScope.folderPaths;
        else if (calendarFolderScope) restoreFolderPaths = calendarFolderScope;
        else if (activeContentType === 'onedrive' && oneDriveFolderSelected.size > 0) restoreFolderPaths = selectionScope.folderPaths;
        else if (activeContentType !== 'chats' && genericFolderSelected.size > 0) restoreFolderPaths = selectionScope.folderPaths;
        // Sending the ticked folders as paths: only rows picked outside them go as ids. Any other scope
        // (calendar filter, chats, plain picks) keeps today's id list.
        const pickedIds = restoreFolderPaths === selectionScope.folderPaths ? selectionScope.itemIds : explicitIds;
        const downloadFolderPaths: string[] | undefined =
        // Online Archive: export every item in the TICKED folders
        // (folder-level PST). Navigation (archiveFolder) no longer
        // scopes the export, so navigating a folder to tick individual
        // items gives item-level PST instead.
        siteFolderSelected.size > 0 || (archiveSelected && archiveFolderChecked.size > 0)
          ? selectionScope.folderPaths
          : calendarFolderScope
          ? calendarFolderScope
          // Same explicit-ticks rule as calendarFolderScope: N
          // ticked events + a ticked calendar filter must export
          // the N events, not the whole calendar (the PST path
          // drops itemIds when folderPaths is present, the ZIP
          // path unions them — both would return the calendar).
          : useCalendarFilter && selectedCalendarPaths.length > 0
          ? selectedCalendarPaths
          : activeContentType === 'onedrive' && oneDriveFolderSelected.size > 0
          ? selectionScope.folderPaths
          : activeContentType !== 'chats' && genericFolderSelected.size > 0
          ? selectionScope.folderPaths
          : undefined;
        const downloadIds = downloadFolderPaths === selectionScope.folderPaths ? selectionScope.itemIds : explicitIds;

        return (
          <>
            <RestoreModal
              isOpen={restoreModalOpen}
              onClose={() => setRestoreModalOpen(false)}
              itemIds={pickedIds}
              snapshotIds={actionSnapshotIds}
              isArchive={archiveSelected}
              itemName={restoreItemName}
              itemType={restoreItemType}
              resourceKind={effectiveResourceKind}
              chatRestoreUnsupported={isChatRestoreUnsupported}
              folderPaths={restoreFolderPaths}
              excludedItemIds={folderExclusions.length > 0 ? folderExclusions : undefined}
              snapshotDate={point.date}
            />
            <DownloadModal
              isOpen={downloadModalOpen}
              onClose={() => setDownloadModalOpen(false)}
              itemIds={downloadIds}
              snapshotIds={actionSnapshotIds}
              isArchive={archiveSelected}
              // Folder-scoped calendar selections put nothing in
              // selectedItems, so fall back to the scope's real size —
              // otherwise the modal would claim "0 events".
              selectedCount={(threadChatId ? folders.find(folder => folder.chatId === threadChatId)?.count : 0) || selectionScope.count || (
                activeContentType === 'calendar' && calendarFilterActive
                  ? calendarScope.count
                  : 0
              )}
              contentType={effectiveContentType}
              preserveTree={oneDriveFolderSelected.size > 0 || genericFolderSelected.size > 0}
              folderPaths={downloadFolderPaths}
              excludedItemIds={folderExclusions.length > 0 ? folderExclusions : undefined}
              snapshotDate={point.date}
              resourceId={selectedResource?.id}
              resourceKind={effectiveResourceKind}
              threadPath={threadPath}
              chatId={threadChatId}
            />
          </>
        );
      })()}
      {selectedResource && (() => {
        const snap = snapshots.find(s => s.id === selectedSnapshotId);
        if (!snap) return null;
        // PostgreSQL gets its own simpler modal (Source DB / Tenant /
        // Server / Destination DB name). SQL keeps the full cascading
        // sub→RG→loc→server flow with the secret picker.
        const isPg = selectedResource.kind === 'azure_postgresql' || selectedResource.kind === 'azure_postgresql_single';
        return isPg ? (
          <AzurePgRecoverModal
            open={azureDbRecoverOpen}
            onClose={() => setAzureDbRecoverOpen(false)}
            resource={selectedResource}
            snapshot={snap}
          />
        ) : (
          <AzureDbRecoverModal
            open={azureDbRecoverOpen}
            onClose={() => setAzureDbRecoverOpen(false)}
            resource={selectedResource}
            snapshot={snap}
          />
        );
      })()}
    </>
  );
}
