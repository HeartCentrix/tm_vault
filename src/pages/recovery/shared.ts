import DOMPurify from 'dompurify';
import { useMemo } from 'react';
import { useRequest } from '../../hooks/useRequest';
import { type SnapshotItemDetail, SnapshotService, type ContentTab } from '../../services/snapshot';
import { folderChecks } from '../../utils/folderSelection';
import { walkAllPages } from '../../utils/folderWalk';

export const NO_FOLDERS: Set<string> = new Set();

export const inactiveFolder = { checked: false, partial: false, inherited: false };

export const inheritedHint = 'Included by a parent folder. Clear the parent to select folders separately.';

export function folderCheckbox(state: ReturnType<ReturnType<typeof folderChecks>>, title: string) {
  return {
    checked: state.checked,
    disabled: state.inherited,
    title: state.inherited ? inheritedHint : title,
    ref: (el: HTMLInputElement | null) => { if (el) el.indeterminate = state.partial; },
  };
}

// Views that render a resource's whole file list (SharePoint, Groups & Teams, Entra, Power BI, Azure DB)
// load every page: one 5,000-row page silently dropped the rest from the list and from select-all.
const emptySnapshotFiles: SnapshotItemDetail[] = [];

export function useSnapshotFiles(snapshotId?: string) {
  const request = useMemo(() => snapshotId ? () => listAllSnapshotFiles(snapshotId) : null, [snapshotId]);
  const { data, loading } = useRequest(request);
  return { items: data?.content ?? emptySnapshotFiles, loading };
}

async function listAllSnapshotFiles(snapshotId: string) {
  const content = await walkAllPages((page, size) => SnapshotService.listSnapshotFiles(snapshotId, page, size), 5000);
  return { content };
}

// Attacker-authored M365 content (email/chat/calendar/Teams bodies) is
// rendered via dangerouslySetInnerHTML. It MUST pass through this as the
// FINAL transform before it hits the DOM — do any src/attachment string
// rewrites on the SOURCE first, then sanitise the result. Scripts, style,
// framed content and all inline event handlers are stripped so payloads
// like <svg onload=…>, <details open ontoggle=…> and <iframe srcdoc=…>
// cannot execute in the operator's session.
export function sanitizeHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed'],
    FORBID_ATTR: ['on*'],
  });
}

// Five fixed content tabs — was previously a string discovered at runtime
// from the snapshot's actual item types.
export type ContentType = ContentTab | '';

export function formatSize(bytes: number): string {
  if (!bytes || bytes === 0) return '0 B';
  if (bytes >= 1099511627776) return `${(bytes / 1099511627776).toFixed(1)} TB`;
  if (bytes >= 1073741824) return `${(bytes / 1073741824).toFixed(1)} GB`;
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(0)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

export function getInitials(name: string): string {
  return name.split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2);
}

// ==================== OneDrive Drive-style components ====================
// Dedicated left panel + middle table for the OneDrive tab. Renders a
// Google-Drive-style layout (My Drive tree on the left, file table in the
// middle) and takes the full width — the right preview panel is hidden for
// this tab so the table has room to breathe.
export function bytesToSize(bytes: number): string {
  if (!bytes) return '—';
  const k = 1024;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  const v = bytes / Math.pow(k, i);
  return `${i === 0 ? v : v.toFixed(1)} ${units[i]}`;
}

// snapshot-service synthesises a subject for recurring OCCURRENCES:
// Graph stores the subject on the SERIES MASTER, so an occurrence's raw
// payload has no `subject` field at all (verified 2026-08-11 — raw keys
// are @odata.etag/@odata.type/end/id/seriesMasterId/start/type and
// raw.subject === null on 946 of the first 1,000 events of the pilot
// calendar). The generated string embeds the start time IN UTC —
// "Event · 6:00 PM" for an event starting 18:00Z — which is the whole
// of QA TMV-008: the chip showed that baked-in UTC clock while the day
// popover formatted the same event's start in the viewer's zone
// (America/Phoenix, UTC-7), a constant 7-hour disagreement. There is no
// second formatter to reconcile; one of the "times" is a string the
// backup produced. Render the synthetic subject as a neutral
// placeholder so the popover's formatted time is the only time on
// screen, and so a fabricated title never poses as the user's own.
// The pattern is deliberately exact — the only false positive is a real
// meeting literally named "Event · 6:00 PM".
const GENERATED_EVENT_SUBJECT_RE = /^Event\s+·\s+\d{1,2}:\d{2}\s?[AP]M$/i;

export function calEventTitle(subject?: string | null): string {
  const s = String(subject ?? '').trim();
  if (!s || GENERATED_EVENT_SUBJECT_RE.test(s)) return '(no subject)';
  return s;
}
