// Labels for the Activity batch drilldown (ActivityRow), pure for vitest.
import type { BatchChildResource } from '../services/activity';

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
