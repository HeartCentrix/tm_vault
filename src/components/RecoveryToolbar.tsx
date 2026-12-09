import { useEffect, useRef, useState } from 'react';
import type { SnapshotItem } from '../services/snapshot';
import './RecoveryToolbar.css';

/**
 * RecoveryToolbar — global toolbar that sits between the content header
 * and the content-type tabs on the Recovery page. Always looks the same;
 * only the callbacks + ids change per resource + content-type.
 *
 * Layout:
 *   ┌────────────────────────────────────────────────────────────┐
 *   │ [ Search … 🔍 ]                                  [Version] │
 *   │                                     [Download] [Recover]    │
 *   └────────────────────────────────────────────────────────────┘
 *
 * Functionality is driven by props so each resource/content-type can
 * wire its own handlers while sharing the layout + style.
 */
export interface RecoveryToolbarProps {
  snapshots: SnapshotItem[];
  selectedSnapshotId: string;
  onSelectSnapshot: (id: string) => void;
  onDownload: () => void;
  onRecover: () => void;
  selectedCount: number;
  downloadError?: string | null;
  /** Disable just the Recover button — useful on content types where
   *  restore isn't supported yet. */
  recoverDisabled?: boolean;
  /** Short visible reason shown beside a disabled Recover button. */
  recoverNote?: string;
  /** Disable just the Download button — same reasoning as above. */
  downloadDisabled?: boolean;
  /** When true, Download stays enabled even with zero selected items.
   *  Used on content types that have a single implicit target (e.g.
   *  Azure DB Configuration = one config file). */
  allowEmptyDownload?: boolean;
  /** When true, Recover stays enabled with zero selected items — e.g.
   *  Azure DB where Restore rebuilds the whole database and no item
   *  selection is needed. */
  allowEmptyRecover?: boolean;
  /** Optional search wiring. Omit to hide the search box (e.g. for
   *  resource kinds where search isn't supported yet). */
  searchValue?: string;
  onSearchChange?: (next: string) => void;
  onSearchSubmit?: () => void;
  searchPlaceholder?: string;
}

/** Custom dropdown replacement for <select>. Native select popup menus
 *  don't honour border-radius; rolling our own is the only way to get
 *  the rounded corners the design asks for. Closes on outside click +
 *  Escape. Keyboard nav + aria attributes make it accessible. */
function VersionDropdown({
  items, value, onChange, formatLabel,
}: {
  items: SnapshotItem[];
  value: string;
  onChange: (id: string) => void;
  formatLabel: (s: SnapshotItem) => string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // For M365 content tabs the parent's `value` (a Tier-2 child snapshot id)
  // isn't in this list of the parent's snapshots, so an exact `find` misses.
  // The list is newest-first and the resolver already defaults to the latest
  // backup, so fall back to items[0] (the newest) instead of showing a bare
  // "Select version" — the newest version IS what's being viewed.
  const selected = items.find(s => s.id === value) || items[0];
  const buttonLabel = items.length === 0
    ? 'No backups yet'
    : selected ? formatLabel(selected) : 'Select version';

  return (
    <div className="recovery-toolbar-version-wrap" ref={rootRef}>
      <button
        type="button"
        className="recovery-toolbar-version-select"
        onClick={() => items.length > 0 && setOpen(o => !o)}
        disabled={items.length === 0}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className="recovery-toolbar-version-current">{buttonLabel}</span>
        <span className="recovery-toolbar-version-caret" aria-hidden>
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </span>
      </button>
      {open && (
        <ul className="recovery-toolbar-version-menu" role="listbox">
          {items.map(s => (
            <li
              key={s.id}
              role="option"
              aria-selected={s.id === value}
              className={`recovery-toolbar-version-opt${s.id === value ? ' active' : ''}`}
              onClick={() => { onChange(s.id); setOpen(false); }}
            >
              {formatLabel(s)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function fmtSnapshotLabel(s: SnapshotItem): string {
  if (!s.createdAt) return s.id.slice(0, 8);
  // Backend TIMESTAMP WITHOUT TIME ZONE columns serialize as
  // "YYYY-MM-DDTHH:MM:SS[.ffffff]" with no Z/offset. Without the
  // suffix, `new Date(...)` interprets the string as LOCAL time,
  // which left the version-picker label shifted by the user's tz
  // offset (IST users saw snapshots stamped ~5.5h in the past).
  // Treat no-tz timestamps as UTC so toLocaleString converts them
  // to the user's local wall-clock.
  const raw = s.createdAt;
  const hasTz = /Z|[+-]\d{2}:?\d{2}$/.test(raw);
  const d = new Date(hasTz ? raw : raw + 'Z');
  if (isNaN(d.getTime())) return s.id.slice(0, 8);
  return d.toLocaleString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit', hour12: true,
  });
}

export default function RecoveryToolbar({
  snapshots,
  selectedSnapshotId,
  onSelectSnapshot,
  onDownload,
  onRecover,
  selectedCount,
  downloadError,
  recoverNote,
  recoverDisabled,
  downloadDisabled,
  allowEmptyDownload,
  allowEmptyRecover,
  searchValue,
  onSearchChange,
  onSearchSubmit,
  searchPlaceholder = 'Search',
}: RecoveryToolbarProps) {
  // One "version" = one "Backup now" click. The backend fans out a
  // single click into three Jobs (Tier-1 ENTRA_USER + Tier-2-urgent
  // for mail/calendar/contacts + Tier-2-heavy for OneDrive/chats),
  // each producing its own Snapshot rows per child resource. All three
  // Jobs share the same `spec.batch_id`, surfaced on every snapshot
  // as `batchId`. Bucket primarily by batchId so cross-resource and
  // cross-Tier children of one click collapse to a single dropdown
  // entry. Without this the dropdown shows N entries per click (one
  // per fan-out resource) even though there's only one logical backup.
  //
  // Fallback chain: batchId → jobId → minute-bucket. The jobId fallback
  // covers legacy snapshots whose Job lacked batch_id in spec; the
  // minute fallback covers ad-hoc snapshots with no Job at all.
  const completed = (() => {
    const all = (snapshots || [])
      .filter(s => (s.status || '').toUpperCase() === 'COMPLETED');
    const buckets = new Map<string, SnapshotItem>();
    for (const s of all) {
      let key: string;
      if (s.batchId) {
        key = `b:${s.batchId}`;
      } else if (s.jobId) {
        key = `j:${s.jobId}`;
      } else {
        const t = s.createdAt ? new Date(
          /Z|[+-]\d{2}:?\d{2}$/.test(s.createdAt) ? s.createdAt : s.createdAt + 'Z'
        ).getTime() : 0;
        key = `t:${Math.floor(t / 60000)}`;
      }
      const prev = buckets.get(key);
      // Keep the row with the highest item_count as canonical — usually
      // the largest content type (mail) — so the dropdown label reflects
      // the run's "main" payload. Backend's newest-wins resolver still
      // expands to all siblings on selection.
      if (!prev || (s.itemCount || 0) > (prev.itemCount || 0)) {
        buckets.set(key, s);
      }
    }
    return Array.from(buckets.values()).sort((a, b) => {
      const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return tb - ta;
    });
  })();

  // If the parent didn't pre-seed `selectedSnapshotId` (Azure DB / VM /
  // SharePoint don't flow through the M365 content-snapshot resolver),
  // default to the newest COMPLETED snapshot so Download / Recover are
  // enabled from the first render.
  useEffect(() => {
    if (!selectedSnapshotId && completed.length > 0) {
      onSelectSnapshot(completed[0].id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSnapshotId, completed.length > 0 ? completed[0].id : '']);

  const hasSnapshot = !!selectedSnapshotId;
  // Download is gated on selection by default — the user has to tick
  // something before exporting. Set `allowEmptyDownload` on tabs where
  // the target is implicit (Azure DB Configuration's single file).
  const disableDownload = !hasSnapshot
    || !!downloadDisabled
    || (selectedCount === 0 && !allowEmptyDownload);
  const disableRecover = !hasSnapshot
    || !!recoverDisabled
    || (selectedCount === 0 && !allowEmptyRecover);

  const showSearch = typeof onSearchChange === 'function';

  return (
    <div className={`recovery-toolbar${showSearch ? '' : ' recovery-toolbar-no-search'}`}>
      {showSearch && (
        <div className="recovery-toolbar-search">
          {/* Input + button share a single bordered pill — the button
              sits inside the same field, no visual gap. */}
          <div className="recovery-toolbar-search-field">
            <input
              type="text"
              className="recovery-toolbar-search-input"
              placeholder={searchPlaceholder}
              value={searchValue || ''}
              onChange={e => onSearchChange!(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && onSearchSubmit) onSearchSubmit(); }}
            />
            <button
              type="button"
              className="recovery-toolbar-search-btn"
              onClick={() => onSearchSubmit && onSearchSubmit()}
              aria-label="Search"
            >
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="7" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
            </button>
          </div>
        </div>
      )}

      <div className="recovery-toolbar-version-section">
        <div className="recovery-toolbar-version">
          <label className="recovery-toolbar-version-label">Version</label>
          <VersionDropdown
            items={completed}
            value={selectedSnapshotId}
            onChange={onSelectSnapshot}
            formatLabel={fmtSnapshotLabel}
          />
        </div>
      </div>

      <div className="recovery-toolbar-actions-section">
        {downloadError && (
          <span className="recovery-toolbar-error">{downloadError}</span>
        )}
        {recoverNote && !downloadError && (
          <span className="recovery-toolbar-note" id="recovery-toolbar-note">{recoverNote}</span>
        )}
        <button
          type="button"
          className="recovery-toolbar-btn recovery-toolbar-btn-download"
          onClick={onDownload}
          disabled={disableDownload}
        >
          {`Download${selectedCount > 0 ? ` (${selectedCount})` : ''}`}
        </button>
        <button
          type="button"
          className="recovery-toolbar-btn recovery-toolbar-btn-recover"
          onClick={onRecover}
          disabled={disableRecover}
          aria-describedby={recoverNote ? 'recovery-toolbar-note' : undefined}
        >
          {`Recover${selectedCount > 0 ? ` (${selectedCount})` : ''}`}
        </button>
      </div>
    </div>
  );
}
