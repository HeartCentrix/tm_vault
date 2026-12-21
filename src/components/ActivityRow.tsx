import { Fragment, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { fetchBatchChildren } from '../services/activity';
import type { ActivityItem, BatchChildResource, BatchChildren, ChatGap } from '../services/activity';
import { shouldShowRetry } from '../utils/retryEligibility';
import { statusGlyph, rollupParentStatus } from '../utils/activityGlyphs';
import { copyWorkProgress } from '../utils/copyWorkProgress';
import { unavailableAttachmentCount, unavailableAttachmentNote } from '../utils/unavailableAttachments';
import { backupTag, runTag, countLabel, bytesLabel, affectedLabel, gapKindLabel, attachmentsSkippedLabel } from '../utils/activityLabels';

interface Props {
  item: ActivityItem;
  // null when the server has no progress estimate yet — render "—"
  // instead of a ratcheted stale percentage. See spec
  // docs/superpowers/specs/2026-05-15-backup-batch-race-fix-design.md.
  displayedProgressPct: number | null;
  renderStatusIcon: (status: string, jobId?: string, jobIds?: string[]) => React.ReactNode;
  formatDate: (iso: string) => string;
  formatBytes?: (n: number) => string;
  // Re-run only the resources in this run that did not complete. Omitted
  // for rows that can't be retried.
  onRetry?: (item: ActivityItem) => void;
  retrying?: boolean;
}

const defaultFmtBytes = (n: number): string => {
  if (n < 1024) return `${n} B`;
  const units = ['KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
  let v = n / 1024;
  for (const u of units) {
    if (v < 1024) return `${v.toFixed(1)} ${u}`;
    v /= 1024;
  }
  return `${v.toFixed(1)} EiB`;
};

const TYPE_LABEL: Record<string, string> = {
  ENTRA_USER:      'User',
  USER_MAIL:       'Mail',
  USER_ONEDRIVE:   'OneDrive',
  USER_CHATS:      'Chats',
  USER_CALENDAR:   'Calendar',
  USER_CONTACTS:   'Contacts',
  USER_ARCHIVE:    'Online Archive',
  MAILBOX:         'Mailbox',
  SHARED_MAILBOX:  'Shared Mailbox',
  ROOM_MAILBOX:    'Room Mailbox',
  SHAREPOINT_SITE: 'SharePoint',
};

// statusGlyph / rollupParentStatus live in ../utils/activityGlyphs so
// the rollup rules are unit-testable.

/** Why a resource ended PARTIAL or FAILED, under its row (TM #35). Text says which, not colour alone. */
/** Full / Incremental pill; text carries the meaning, colour only groups. */
function BackupTag({ tag }: { tag: string | null }) {
  if (!tag) return <span />;
  return <span className={`mini-tag ${tag.startsWith('Full') ? 'is-full' : 'is-incremental'}`}>{tag}</span>;
}

function ResourceReason({ resource }: { resource: BatchChildResource }) {
  const issue = !!resource.reason && (resource.status === 'PARTIAL' || resource.status === 'FAILED');
  const skipped = attachmentsSkippedLabel(resource.attachmentsSkipped);
  if (!issue && !skipped) return null;
  const failed = resource.status === 'FAILED';
  const affected = issue ? affectedLabel(resource) : null;
  return (
    <>
      {issue && (
        <div className={`mini-reason ${failed ? 'is-failed' : 'is-partial'}`}>
          <span className="mini-reason-label">{failed ? 'Failed' : 'Partial'}{affected && ` (${affected})`}</span>: {resource.reason}
        </div>
      )}
      {issue && <GapDetails resource={resource} />}
      {skipped && <div className="mini-reason is-note">{skipped}</div>}
    </>
  );
}

const chatLabel = (c: ChatGap) => c.name || c.chatId;
const pathLabel = (p: string) => p || '(root)';
const shown = (rows: unknown[], total: number) => (total > rows.length ? ` (showing ${rows.length} of ${total.toLocaleString()})` : '');

/** Per-folder and per-chat breakdown behind a Partial/Failed reason (TM: a reason per chat and per folder). */
function GapDetails({ resource }: { resource: BatchChildResource }) {
  const archive = resource.archiveGaps;
  const chats = resource.chatGaps;
  if (!archive && !chats) return null;
  return (
    <details className="mini-gaps">
      <summary>Show details</summary>
      {!!archive?.items.length && (
        <table className="mini-gap-table">
          <caption>Items not backed up</caption>
          <thead><tr><th scope="col">Reason</th><th scope="col" className="num">Items</th><th scope="col">Top folders</th></tr></thead>
          <tbody>
            {archive.items.map((g) => (
              <tr key={g.kind}>
                <td title={g.kind}>{gapKindLabel(g.kind)}</td>
                <td className="num">{g.count.toLocaleString()}</td>
                <td>{g.top_paths.map((p) => `${pathLabel(p.path)} (${p.count.toLocaleString()})`).join(', ') || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!!archive?.folders.length && (
        <table className="mini-gap-table">
          <caption>Folders not fully read</caption>
          <thead><tr><th scope="col">Reason</th><th scope="col" className="num">Folders</th><th scope="col">Examples</th></tr></thead>
          <tbody>
            {archive.folders.map((g) => (
              <tr key={`${g.kind}-${g.status ?? ''}`}>
                <td title={g.kind}>{gapKindLabel(g.kind, g.status)}</td>
                <td className="num">{g.count.toLocaleString()}</td>
                <td>{g.paths.map(pathLabel).join(', ') || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!!chats?.incomplete.length && (
        <table className="mini-gap-table">
          <caption>Incomplete chats{shown(chats.incomplete, chats.incompleteTotal)}</caption>
          <thead><tr><th scope="col">Chat</th><th scope="col">Reason</th></tr></thead>
          <tbody>
            {chats.incomplete.map((c) => (
              <tr key={c.chatId}><td title={c.chatId}>{chatLabel(c)}</td><td>{c.reason || '—'}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      {!!chats?.inaccessible.length && (
        <table className="mini-gap-table">
          <caption>Chats Microsoft refused, not in the backup{shown(chats.inaccessible, chats.inaccessibleTotal)}</caption>
          <thead><tr><th scope="col">Chat</th><th scope="col">Reason</th></tr></thead>
          <tbody>
            {chats.inaccessible.map((c) => (
              <tr key={c.chatId}><td title={c.chatId}>{chatLabel(c)}</td><td>{c.reason || '—'}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      {!!chats?.exportFallback.length && (
        <p className="mini-gap-note">
          Read from the user&apos;s Teams export (Microsoft refused the direct read){shown(chats.exportFallback, chats.exportFallbackTotal)}:{' '}
          {chats.exportFallback.map(chatLabel).join(', ')}
        </p>
      )}
    </details>
  );
}


const LEAF_PAGE_SIZE = 50;

export function ActivityRow({
  item,
  displayedProgressPct,
  renderStatusIcon,
  formatDate,
  formatBytes,
  onRetry,
  retrying,
}: Props) {
  const fmtBytes = formatBytes || defaultFmtBytes;
  const [open, setOpen] = useState(false);
  const [children, setChildren] = useState<BatchChildren | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(LEAF_PAGE_SIZE);
  const copyProgress = copyWorkProgress(item);
  const displayStatus = copyProgress.status;
  const progressPct = copyProgress.pending && displayedProgressPct != null
    ? Math.min(displayedProgressPct, 99) : displayedProgressPct;

  const canOpen = !!item.batchId;

  const openModal = async () => {
    if (!canOpen) return;
    setOpen(true);
    if (!children && !loading) {
      setLoading(true);
      try {
        const data = await fetchBatchChildren(item.batchId!);
        setChildren(data);
        setErr(null);
      } catch (e: unknown) {
        setErr(e instanceof Error ? e.message : 'failed to load');
      } finally {
        setLoading(false);
      }
    }
  };

  const closeModal = () => {
    setOpen(false);
    setVisibleCount(LEAF_PAGE_SIZE);  // reset paging on close
  };

  // Live refresh: while the modal is open AND the batch is still
  // in progress, repoll the children endpoint so the per-user x
  // per-workload breakdown updates without the operator closing /
  // reopening the modal. (2026-05-16 report: "i not want had to have
  // the need to see the new tier discovered and backend up info it
  // should show me in realtime instantly" — Tier-2 sub-rows appeared
  // only after manual refresh because the initial fetch landed
  // before Tier-2 discovery completed.)
  //
  // 2 s cadence — feels close to real-time without hammering the
  // endpoint. The /batches/{id}/children query is a single CTE
  // walk; one extra request every 2 s during an open modal is
  // negligible. We:
  //   * fire an immediate tick on mount so we don't wait the
  //     interval before the first refresh,
  //   * swallow errors so a transient 5xx doesn't blank out the
  //     last-good payload — next tick replaces it cleanly,
  //   * tear down on close / status flip to terminal so we don't
  //     poll forever on a Done row that can't change.
  useEffect(() => {
    if (!open || !item.batchId || displayStatus !== 'In Progress') return;
    let cancelled = false;
    const tick = async () => {
      try {
        const data = await fetchBatchChildren(item.batchId!);
        if (!cancelled) setChildren(data);
      } catch {
        // keep prior children; transient errors are not user-facing
      }
    };
    void tick();  // immediate refresh on open
    const id = setInterval(tick, 2000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [open, displayStatus, item.batchId]);

  const warnings = item.warnings;
  const hasWarnings = !!warnings && ((warnings.partial || 0) + (warnings.failed || 0) > 0);
  // Workloads skipped because the user has no M365 license — a neutral,
  // informational chip (NOT a warning). This is why a partially-licensed
  // user's backup reads "Completed · N skipped (no license)" instead of
  // stalling at "In Progress".
  const skippedNoLicense = warnings?.skipped_no_license || 0;
  // Finished export whose chats referenced attachments never captured at
  // backup time: a warning (amber), not a failure; the download still works.
  const unavailableNote = displayStatus === 'Done' ? unavailableAttachmentNote(unavailableAttachmentCount(item)) : null;

  const rowClickProps = canOpen
    ? { onClick: openModal, style: { cursor: 'pointer' as const } }
    : {};

  return (
    <>
      <tr {...rowClickProps}>
        <td>{formatDate(item.start_time)}</td>
        <td><span className="operation-badge">{item.operation}</span></td>
        <td className="object-cell">
          {item.object}
          {item.actorEmail && <div className="actor-email">Requested by {item.actorEmail}</div>}
        </td>
        <td>
          <span className="status-cell">
            {renderStatusIcon(displayStatus, item.operation === 'DOWNLOAD' ? undefined : item.id, item.jobIds)}
            {/* Retry re-runs ONLY the resources that did not complete.
                Hidden on a clean run and while the run is still going —
                see shouldShowRetry. It does not mutate this row: the
                re-run surfaces as its own Activity entry, because
                rewriting history here is how rows got stuck reading
                "In Progress" forever. */}
            {onRetry && shouldShowRetry({ ...item, status: displayStatus }) && (
              <button
                type="button"
                className="status-badge-retry"
                title="Re-run the resources that did not complete"
                aria-label="Retry incomplete resources"
                disabled={retrying}
                onClick={(e) => { e.stopPropagation(); onRetry(item); }}
              >
                {retrying ? (
                  <span className="spinner-small" aria-hidden />
                ) : (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden>
                    <polyline points="23 4 23 10 17 10" />
                    <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
                  </svg>
                )}
              </button>
            )}
          </span>
        </td>
        <td>{formatDate(item.finish_time)}</td>
        <td className="details-cell">
          <div className="activity-row-details">
            <span>{copyProgress.message || item.details || '—'}{copyProgress.records && ` · ${copyProgress.records}`}</span>
            {hasWarnings && (
              <span
                className="activity-row-warning-chip"
                title={`${warnings!.partial || 0} partial, ${warnings!.failed || 0} failed`}
              >
                ⚠ {warnings!.partial || 0} partial · {warnings!.failed || 0} failed
              </span>
            )}
            {item.exportExpired ? (
              <span className="activity-row-warning-chip" role="note">
                Export expired. Create a new export.
              </span>
            ) : item.exportExpiresAt && (
              <span className="activity-row-skip-chip" role="note">
                Download expires {formatDate(item.exportExpiresAt)}
              </span>
            )}
            {unavailableNote && (
              <span className="activity-row-warning-chip" role="note" title={unavailableNote}>
                ⚠ {unavailableNote}
              </span>
            )}
            {skippedNoLicense > 0 && (
              <span
                className="activity-row-skip-chip"
                tabIndex={0}
                role="note"
                data-tooltip={`${skippedNoLicense} workload${skippedNoLicense === 1 ? '' : 's'} skipped — the user has no M365 license for ${skippedNoLicense === 1 ? 'it' : 'them'}. Resumes automatically once a license is assigned.`}
                aria-label={`${skippedNoLicense} workload${skippedNoLicense === 1 ? '' : 's'} skipped, no M365 license`}
                onClick={(e) => e.stopPropagation()}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                  <line x1="4.5" y1="4.5" x2="19.5" y2="19.5" />
                </svg>
                {skippedNoLicense} skipped (no license)
              </span>
            )}
          </div>
          {displayStatus === 'In Progress' && (
            <div className="activity-row-progress">
              {progressPct == null ? (
                <span className="activity-row-progress-unknown">—</span>
              ) : (
                <>
                  {/* Track is a fixed-width container so the % label
                      sitting alongside doesn't get pushed right as the
                      bar grows. Previously bar + label were direct
                      flex siblings and the label slid with the bar's
                      `width: N%` (2026-05-16 UX report). */}
                  <div className="activity-row-progress-track">
                    <div
                      className="activity-row-progress-bar"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                  <span className="activity-row-progress-label">
                    {progressPct}%
                  </span>
                </>
              )}
            </div>
          )}
        </td>
      </tr>

      {open && createPortal(
        <div className="modal-overlay" onClick={closeModal}>
          <div className="audit-modal-compact mini-modal" onClick={(e) => e.stopPropagation()}>
            <button className="modal-close-x" onClick={closeModal}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
            <div className="modal-compact-content">
              {/* Header — single line: operation · status · % */}
              <div className="mini-header">
                <span className="mini-operation">{item.operation}</span>
                <span className="mini-sep">·</span>
                <span className={`mini-status ${statusGlyph(displayStatus === 'In Progress' ? 'IN_PROGRESS' : displayStatus === 'Done' ? 'COMPLETED' : displayStatus === 'Failed' ? 'FAILED' : displayStatus === 'Partial' ? 'PARTIAL' : displayStatus === 'Expired' ? 'EXPIRED' : 'PENDING').cls}`}>
                  {displayStatus}
                </span>
                {displayStatus === 'In Progress' && (
                  <>
                    <span className="mini-sep">·</span>
                    <span className="mini-pct">
                      {progressPct == null ? '—' : `${progressPct}%`}
                    </span>
                  </>
                )}
                {children && runTag(children.resources) && (
                  <>
                    <span className="mini-sep">·</span>
                    <BackupTag tag={runTag(children.resources)} />
                  </>
                )}
              </div>
              <div className="mini-subheader">
                {formatDate(item.start_time)}
                {item.finish_time && ` → ${formatDate(item.finish_time)}`}
                <span className="mini-sep">·</span>
                {item.object}
              </div>

              {loading && <div className="mini-loading">Loading…</div>}
              {err && <div className="mini-error">Error: {err}</div>}

              {children && (() => {
                const groups = children.resources;
                const visibleGroups = groups.slice(0, visibleCount);
                const remaining = groups.length - visibleGroups.length;
                return (
                  <div className="mini-tree">
                    {visibleGroups.map((parent) => {
                      const kids = parent.children ?? [];
                      const pGlyph = statusGlyph(
                        rollupParentStatus(parent.status, kids),
                      );
                      return (
                        <div className="mini-group" key={parent.resourceId}>
                          <div className="mini-parent">
                            <span className={`mini-glyph ${pGlyph.cls}`} title={pGlyph.label}>{pGlyph.ch}</span>
                            <span className="mini-name">{parent.displayName || parent.resourceId}</span>
                          </div>
                          {kids.map((child) => {
                            const cGlyph = statusGlyph(child.status);
                            return (
                              <Fragment key={child.resourceId}>
                              <div className="mini-child">
                                <span className={`mini-glyph ${cGlyph.cls}`} title={cGlyph.label}>{cGlyph.ch}</span>
                                <span className="mini-type">{TYPE_LABEL[child.type] || child.type}</span>
                                <BackupTag tag={backupTag(child)} />
                                <span className="mini-count" title={child.skippedNoLicense && child.licenseHint ? `No ${child.licenseHint} license` : undefined}>
                                  {countLabel(child)}
                                </span>
                                <span
                                  className="mini-bytes"
                                  title={
                                    child.bytesTotal != null && child.bytesTotal > 0
                                      ? `${fmtBytes(child.bytesAdded ?? 0)} added · ${fmtBytes(child.bytesTotal)} total`
                                      : undefined
                                  }
                                >
                                  {bytesLabel(child, fmtBytes)}
                                </span>
                              </div>
                              <ResourceReason resource={child} />
                              </Fragment>
                            );
                          })}
                          {/* Tier-1-only resources (no children) render their own metrics inline */}
                          {kids.length === 0 && (parent.itemCount != null || parent.bytesAdded != null) && (
                            <div className="mini-child">
                              <span className="mini-glyph glyph-spacer">&nbsp;</span>
                              <span className="mini-type">{TYPE_LABEL[parent.type] || parent.type}</span>
                              <BackupTag tag={backupTag(parent)} />
                              <span className="mini-count">{countLabel(parent)}</span>
                              <span
                                className="mini-bytes"
                                title={
                                  parent.bytesTotal != null && parent.bytesTotal > 0
                                    ? `${fmtBytes(parent.bytesAdded ?? 0)} added · ${fmtBytes(parent.bytesTotal)} total`
                                    : undefined
                                }
                              >
                                {bytesLabel(parent, fmtBytes)}
                              </span>
                            </div>
                          )}
                          {kids.length === 0 && <ResourceReason resource={parent} />}
                        </div>
                      );
                    })}
                    {remaining > 0 && (
                      <div className="mini-show-more">
                        <button
                          type="button"
                          className="mini-show-more-link"
                          onClick={() => setVisibleCount((n) => n + LEAF_PAGE_SIZE)}
                        >
                          {visibleGroups.length} of {groups.length} · Show {Math.min(LEAF_PAGE_SIZE, remaining)} more
                        </button>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
