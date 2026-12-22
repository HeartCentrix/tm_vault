import { API } from '../../config/api';
import { type RecoveryItem } from '../../services/recovery';
import { fmtLocalDate } from '../../utils/datetime';
import { folderChecks } from '../../utils/folderSelection';
import { FolderIcon, odFileIcon } from './fileIcons';
import { folderCheckbox, bytesToSize } from './shared';

// Normalize Graph paths so the tree lines up with the items returned by
// /onedrive: backend strips "/drives/{id}/root:" and we treat "/" as the
// "My Drive" root. Empty path or "/" → root.
function odNormalizePath(p: string | null | undefined): string {
  if (!p || p === '') return '/';
  return p.startsWith('/') ? p : '/' + p;
}

// Return the direct-child folder names for a given parent path, sorted.
// e.g. folders=["/Documents", "/Documents/Sub", "/Attachments"],
// parent="/" → ["Attachments", "Documents"]; parent="/Documents" → ["Sub"].
function odDirectSubfolders(folders: Array<{ path: string; count: number }>, parent: string): Array<{ name: string; fullPath: string }> {
  const p = parent === '/' ? '' : parent;
  const seen = new Map<string, string>();
  for (const f of folders) {
    const full = odNormalizePath(f.path);
    if (parent === '/') {
      // direct children of root: one segment after "/"
      const rest = full.slice(1);
      if (!rest) continue;
      const first = rest.split('/')[0];
      seen.set(first, '/' + first);
    } else {
      if (!full.startsWith(p + '/')) continue;
      const rest = full.slice(p.length + 1);
      if (!rest) continue;
      const first = rest.split('/')[0];
      if (first) seen.set(first, p + '/' + first);
    }
  }
  return Array.from(seen.entries())
    .map(([name, fullPath]) => ({ name, fullPath }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function OneDriveIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M17.92,11a6,6,0,0,0-11.16-2A4.5,4.5,0,0,0,7.5,18h10a3.49,3.49,0,0,0,.42-7Z" />
    </svg>
  );
}

function RecentIcon() {
  return (
    <svg viewBox="0 0 15 15" fill="currentColor" xmlns="http://www.w3.org/2000/svg" aria-hidden>
      <path d="M7.5 7.5H7C7 7.63261 7.05268 7.75979 7.14645 7.85355L7.5 7.5ZM7.5 14C3.91015 14 1 11.0899 1 7.5H0C0 11.6421 3.35786 15 7.5 15V14ZM14 7.5C14 11.0899 11.0899 14 7.5 14V15C11.6421 15 15 11.6421 15 7.5H14ZM7.5 1C11.0899 1 14 3.91015 14 7.5H15C15 3.35786 11.6421 0 7.5 0V1ZM7.5 0C3.35786 0 0 3.35786 0 7.5H1C1 3.91015 3.91015 1 7.5 1V0ZM7 3V7.5H8V3H7ZM7.14645 7.85355L10.1464 10.8536L10.8536 10.1464L7.85355 7.14645L7.14645 7.85355Z" />
    </svg>
  );
}

export function OneDriveLeftPanel({
  view, setView,
}: {
  view: 'my-drive' | 'recent';
  setView: (v: 'my-drive' | 'recent') => void;
}) {
  // Only ONE handler per click — setView already writes both view+folder
  // atomically via patchSearchParams in the caller. Calling a separate
  // setSelectedFolder right after would just overwrite view with a stale
  // value (that was the Recent-does-nothing bug).
  return (
    <div className="od-left">
      <button
        className={`od-left-section ${view === 'my-drive' ? 'active' : ''}`}
        onClick={() => setView('my-drive')}
      >
        <span className="od-left-icon od-left-icon-svg" aria-hidden><OneDriveIcon /></span>
        <span className="od-left-label">My Drive</span>
      </button>
      <button
        className={`od-left-section ${view === 'recent' ? 'active' : ''}`}
        onClick={() => setView('recent')}
      >
        <span className="od-left-icon od-left-icon-svg" aria-hidden><RecentIcon /></span>
        <span className="od-left-label">Recent</span>
      </button>
    </div>
  );
}

// The only two orderings /onedrive actually implements. Probed against
// the live endpoint on 2026-08-11: `name_asc` is the default and
// `modified_desc` genuinely orders by lastModifiedDateTime (monotonic
// over 50 rows, and a different row order from `created_desc`), while
// `name_desc`, `created_asc`, `modified_asc` and `size_asc|desc` are all
// silently ignored and fall back to name order. The header therefore
// offers exactly these two and nothing else — the old UI drew a sort
// arrow on Name with no handler anywhere, implying four sortable
// columns where there were none (QA TMV-014).
export type OneDriveSort = 'name_asc' | 'modified_desc';

export function OneDriveTable({
  items, folders, view, selectedFolder, onOpenFolder,
  selectedItems, onToggleItem, onSelectAll, allChecked, allIndeterminate,
  onFolderCheck, folderBusy, checkFolder,
  snapshotId, sort, onSortChange, emptyLabel, selectLabel,
}: {
  items: RecoveryItem[];
  folders: Array<{ path: string; count: number }>;
  view: 'my-drive' | 'recent';
  selectedFolder: string;
  onOpenFolder: (path: string) => void;
  selectedItems: Set<string>;
  onToggleItem: (id: string) => void;
  onSelectAll: (checked: boolean) => void;
  allChecked: boolean;
  /** Some-but-not-all of the visible page is selected. Drives the
   *  header checkbox's indeterminate dash (QA TMV-013). */
  allIndeterminate: boolean;
  onFolderCheck: (folderPath: string) => void;
  folderBusy: Set<string>;
  checkFolder: ReturnType<typeof folderChecks>;
  snapshotId: string | null;
  emptyLabel: string;
  selectLabel: string;
  sort: OneDriveSort;
  onSortChange: (next: OneDriveSort) => void;
}) {
  // In My Drive mode we interleave direct subfolders at the top of the list
  // so the UX mirrors a real file explorer. In Recent mode we skip folders
  // entirely — the whole point of Recent is a flat timeline.
  const currentParent = selectedFolder === 'all' ? '/' : (selectedFolder || '/');
  const subFolders = view === 'my-drive' ? odDirectSubfolders(folders, currentParent) : [];

  return (
    <div className="od-table">
      <div className="od-table-head">
        <div className="od-th od-th-check">
          <input
            type="checkbox"
            checked={allChecked}
            ref={(el) => { if (el) el.indeterminate = !allChecked && allIndeterminate; }}
            // Intent from the rendered state, not from the browser's
            // checked flip — an indeterminate box always reports
            // checked=true, which would make a partial selection
            // impossible to clear. See the mail header for the same
            // rule.
            onChange={() => onSelectAll(!(allChecked || allIndeterminate))}
            aria-label={selectLabel}
          />
        </div>
        {/* Recent is a fixed most-recently-modified window, so its
            order isn't the user's to change — the sort buttons only
            appear in My Drive. */}
        <div className="od-th od-th-name">
          {view === 'my-drive' ? (
            <button
              type="button"
              className="od-th-sort"
              aria-sort={sort === 'name_asc' ? 'ascending' : 'none'}
              onClick={() => onSortChange('name_asc')}
            >
              Name {sort === 'name_asc' && <span className="od-th-arrow" aria-hidden>↑</span>}
            </button>
          ) : 'Name'}
        </div>
        <div className="od-th od-th-owner">Owner</div>
        <div className="od-th od-th-modified">
          {view === 'my-drive' ? (
            <button
              type="button"
              className="od-th-sort"
              aria-sort={sort === 'modified_desc' ? 'descending' : 'none'}
              onClick={() => onSortChange('modified_desc')}
            >
              Last modified {sort === 'modified_desc' && <span className="od-th-arrow" aria-hidden>↓</span>}
            </button>
          ) : 'Last modified'}
        </div>
        <div className="od-th od-th-size">File size</div>
      </div>

      <div className="od-table-body">
        {!items.length && !subFolders.length && (
          <div className="empty-state" role="status"><p>{emptyLabel}</p></div>
        )}
        {subFolders.map(sf => {
          const busy = folderBusy.has(sf.fullPath);
          const state = checkFolder(sf.fullPath);
          return (
            <div
              key={`folder:${sf.fullPath}`}
              className={`od-row od-row-folder ${state.checked ? 'selected' : ''}`}
              onClick={() => onOpenFolder(sf.fullPath)}
            >
              <div className="od-td od-td-check" onClick={e => e.stopPropagation()}>
                <input
                  type="checkbox"
                  {...folderCheckbox(state, 'Select this folder and its subfolders')}
                  onChange={(e) => { e.stopPropagation(); onFolderCheck(sf.fullPath); }}
                  onClick={e => e.stopPropagation()}
                />
                {busy && <span style={{ marginLeft: 4, fontSize: 10, color: '#6b7280' }}>...</span>}
              </div>
              <div className="od-td od-td-name">
                <span className="od-row-icon" aria-hidden>{FolderIcon}</span>
                <span className="od-row-name">{sf.name}</span>
              </div>
              <div className="od-td od-td-owner">—</div>
              <div className="od-td od-td-modified">—</div>
              <div className="od-td od-td-size">—</div>
            </div>
          );
        })}

        {items.map((item) => {
          const raw = item.metadata?.raw || item;
          const owner = raw.createdBy?.user?.displayName
            || raw.lastModifiedBy?.user?.displayName
            || '—';
          const modified = raw.lastModifiedDateTime || raw.createdDateTime || item.date || item.createdAt;
          const size = item.contentSize ?? raw.size ?? 0;
          const hasBlob = !!item.blobPath;
          return (
            <div
              key={item.id}
              className={`od-row od-row-file ${selectedItems.has(item.id) ? 'selected' : ''}`}
            >
              <div className="od-td od-td-check" onClick={e => e.stopPropagation()}>
                <input
                  type="checkbox"
                  checked={selectedItems.has(item.id)}
                  onChange={() => onToggleItem(item.id)}
                />
              </div>
              <div className="od-td od-td-name" title={item.name}>
                {hasBlob && snapshotId ? (
                  <a
                    className="od-row-link"
                    href={API.SNAPSHOTS.ITEM_CONTENT_DOWNLOAD(snapshotId, item.id)}
                    // `download` attribute hints the browser to save with
                    // this filename even if Content-Disposition gets
                    // stripped by a proxy/gateway along the way.
                    download={item.name || undefined}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={e => e.stopPropagation()}
                    title={`Download ${item.name}`}
                  >
                    <span className="od-row-icon" aria-hidden>{odFileIcon(item.name || '')}</span>
                    <span className="od-row-name">{item.name}</span>
                  </a>
                ) : (
                  <>
                    <span className="od-row-icon" aria-hidden>{odFileIcon(item.name || '')}</span>
                    <span className="od-row-name">{item.name}</span>
                    {!hasBlob && <span className="od-row-tag">metadata only</span>}
                  </>
                )}
              </div>
              <div className="od-td od-td-owner">{owner}</div>
              <div className="od-td od-td-modified">{modified ? fmtLocalDate(modified, { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}</div>
              <div className="od-td od-td-size">{size ? bytesToSize(size) : '—'}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
