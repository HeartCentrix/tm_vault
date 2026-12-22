// Labels for the Activity batch drilldown (ActivityRow), pure for vitest.
import type { BatchChildResource } from '../services/activity';

export const TYPE_LABEL: Record<string, string> = {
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

type Row = Partial<Omit<BatchChildResource, 'children'>> & { children?: Row[] };

// Only rows that actually ran carry a tag; firstBackup is absent without a snapshot.
const TAGGED = new Set(['COMPLETED', 'PARTIAL', 'IN_PROGRESS', 'FAILED']);

/** Full = the resource's first settled backup (everything read); Incremental = added since the last one. */
export function backupTag(r: Row): 'Full' | 'Incremental' | null {
  if (typeof r.firstBackup !== 'boolean' || !TAGGED.has((r.status || '').toUpperCase())) return null;
  return r.firstBackup ? 'Full' : 'Incremental';
}

/** Run-level tag over the workload rows (a user's own row is excluded when it has workloads). */
export function runTag(resources: Row[]): string | null {
  const rows = resources.flatMap((r) => (r.children?.length ? r.children : [r]));
  const tags = rows.map(backupTag).filter((t) => t !== null);
  if (!tags.length) return null;
  const firsts = tags.filter((t) => t === 'Full').length;
  if (firsts === tags.length) return 'Full';
  return firsts ? `Incremental · ${firsts} first backup${firsts === 1 ? '' : 's'}` : 'Incremental';
}

export function countLabel(r: Row): string {
  if (r.skippedNoLicense) return 'No license';
  const status = (r.status || '').toUpperCase();
  // Archive rows exist only when Microsoft reports an archive; total 0 on a finished run = it holds nothing.
  if (r.type === 'USER_ARCHIVE' && status === 'COMPLETED' && r.itemCountTotal === 0) {
    return 'Empty, 0 items in the archive';
  }
  if (r.type === 'USER_CHATS' && status === 'IN_PROGRESS' && r.chatListDone === false) return 'Finding chats…';
  if (noChanges(r)) return 'No changes';
  if (r.itemCount == null) return '—';
  const n = r.itemCount.toLocaleString();
  return r.type === 'USER_CHATS' && status === 'IN_PROGRESS' && r.chatListDone ? `${n} backed up so far` : n;
}

/** A finished incremental that found nothing new: say so instead of a bare 0 and a dash. */
function noChanges(r: Row): boolean {
  const status = (r.status || '').toUpperCase();
  // COMPLETED only: a PARTIAL run with 0 new may have failed to read changes, so it keeps the bare 0.
  return status === 'COMPLETED' && backupTag(r) === 'Incremental'
    && r.itemCount === 0 && (r.bytesAdded ?? 0) <= 0;
}

export function bytesLabel(r: Row, fmt: (n: number) => string): string {
  if (noChanges(r)) return '';
  if (r.bytesAdded == null || r.bytesAdded <= 0) return '—';
  return `${backupTag(r) === 'Incremental' ? '+' : ''}${fmt(r.bytesAdded)}`;
}

const n = (v: number) => v.toLocaleString();
export const plural = (v: number, word: string) => `${n(v)} ${word}${v === 1 ? '' : word.endsWith('x') ? 'es' : 's'}`;

/** How many items/folders/chats a PARTIAL or FAILED row left out, for next to its label. */
export function affectedLabel(r: Row): string | null {
  const parts: string[] = [];
  const items = (r.archiveGaps?.items ?? []).reduce((t, g) => t + g.count, 0);
  const folders = (r.archiveGaps?.folders ?? []).reduce((t, g) => t + g.count, 0);
  if (items) parts.push(plural(items, 'item'));
  if (folders) parts.push(plural(folders, 'folder'));
  if (r.chatGaps?.incompleteCount) parts.push(plural(r.chatGaps.incompleteCount, 'chat'));
  return parts.length ? `${parts.join(', ')} affected` : null;
}

const KIND_LABEL: Record<string, string> = {
  no_receipt: 'Not stored',
  source_changed: 'Changed during backup',
  count_reconciliation_pending: 'Item count not confirmed',
  count_metadata_unavailable: 'Microsoft gave no item count',
  required_folder_not_covered: 'Required folder not backed up',
  export_item_error: 'Microsoft answered with an error for the item',
};

/** identity_conflict → "Identity conflict"; known kinds get plainer words. */
export function gapKindLabel(kind: string, status?: string | null): string {
  if (status) return `HTTP ${status}`;
  const words = KIND_LABEL[kind] ?? kind.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
