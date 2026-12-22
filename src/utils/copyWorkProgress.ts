import type { ActivityItem } from '../services/activity';
import { hasLeftOut } from './notBackedUp';

const PHASE_LABELS: Record<string, string> = {
  CAPTURING: 'Capturing backup data',
  QUEUED: 'Waiting for backup processing capacity',
  RUNNING: 'Preparing backup records',
  WAITING_RESUME: 'Finalizing backup',
};

export function copyWorkProgress(item: ActivityItem) {
  const copy = item.operation === 'BACKUP' ? item.copy_work : null;
  let status = item.status;
  // The batch API keeps the legacy Done + warnings wire format even
  // when retention has already removed the individual snapshot rows.
  if (item.operation === 'BACKUP' && status === 'Done' &&
      ((item.warnings?.partial ?? 0) > 0 || (item.warnings?.failed ?? 0) > 0)) {
    status = 'Partial';
  }
  let message: string | undefined;
  let pending = false;
  if (copy && !['Canceled', 'Expired', 'Failed'].includes(status)) {
    message = PHASE_LABELS[copy.state];
    if (message) {
      pending = true;
      status = 'In Progress';
    } else if (copy.state === 'FAILED') {
      const captured = status === 'Partial' || (copy.committed_rows || 0) > 0 || (copy.committed_bytes || 0) > 0
        || (item.bytesDone || item.data_backed_up || 0) > 0
        || (item.counts?.done || 0) + (item.counts?.partial || 0) > 0;
      status = captured ? 'Partial' : 'Failed';
      message = captured ? 'Backup records are incomplete' : 'Backup records could not be prepared';
    }
  }
  const provider = item.operation === 'BACKUP' ? item.provider_work : null;
  if (provider && !['Canceled', 'Expired', 'Failed'].includes(item.status)) {
    const providerLabels: Record<string, string> = {
      WAITING: 'Waiting for Microsoft; backup will resume automatically',
      RUNNING: 'Capturing backup data',
      SETTLING: 'Finalizing backup',
    };
    const providerLabel = providerLabels[provider.state];
    if (providerLabel) {
      pending = true;
      status = 'In Progress';
      message = providerLabel;
    } else if (provider.state === 'INCOMPLETE' && !pending) {
      const captured = status === 'Partial' || (item.bytesDone || item.data_backed_up || 0) > 0
        || (item.counts?.done || 0) + (item.counts?.partial || 0) > 0;
      status = captured ? 'Partial' : 'Failed';
      message = [message, 'Some backup content could not be captured'].filter(Boolean).join(' · ');
    }
  }
  if (status === 'Partial') {
    // The service normalizes these rows once, then the table renders them again.
    // Keep the specific saved evidence alongside the copy or provider message.
    const detail = item.details?.trim().replace(/^Completed · /i, '');
    const evidence = detail && !/^(?:completed|partial|in progress|progress:.*|—)$/i.test(detail)
      ? detail : undefined;
    if (message) {
      if (evidence && !evidence.includes(message)) message += ` · ${evidence}`;
      else if (evidence) message = evidence;
    } else {
      const sample = item.warnings?.sample?.trim();
      // The row shows the exclusion sentence beside this; it is the reason.
      const fallback = item.exclusionSummary && hasLeftOut(item.exclusionSides) ? ''
        : item.operation === 'BACKUP' ? 'Snapshot reason unavailable' : 'Reason unavailable';
      if (evidence && / backed up$/i.test(evidence)) {
        message = [evidence, sample || fallback].filter(Boolean).join(' · ');
      } else {
        message = evidence || sample || fallback;
      }
    }
  }
  const rows = copy?.committed_rows;
  const recordLabel = rows === 1 ? 'record' : 'records';
  const records = message && rows != null && Number.isFinite(rows) && rows > 0
    ? `${rows.toLocaleString()} ${recordLabel} prepared` : undefined;
  return { status, message, pending, records };
}
