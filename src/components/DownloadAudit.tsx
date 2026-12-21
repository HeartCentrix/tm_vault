import type { AuditItem } from '../services/audit';
import { downloadActions } from '../services/downloadActions';

function failureReason(reason: unknown, status: unknown) {
  if (reason === 'EXPORT_EXPIRED') return 'Export expired';
  if (reason === 'NOT_READY') return 'Export is not ready';
  if (reason === 'CLIENT_DISCONNECTED') return 'Client disconnected';
  if (typeof reason === 'string' && /^HTTP_[45]\d\d$/.test(reason)) return reason.replace('_', ' ');
  if (typeof status === 'number' && Number.isInteger(status)) return 'HTTP ' + status;
}

export function DownloadAudit({ event }: { event: AuditItem }) {
  if (!Object.hasOwn(downloadActions, event.operation)) return null;
  let details: Record<string, unknown> = {};
  try {
    details = JSON.parse(event.details || '{}') ?? {};
  } catch {
    // Older events may have plain text details. Keep the top-level identifiers.
  }
  const fields = [
    ['Outcome', event.outcome?.replaceAll('_', ' ')],
    ['File', details.filename],
    ['Item type', details.itemType],
    ['Bytes sent', details.bytes_sent ?? details.bytesSent ?? details.byteSize],
    ['Reason', failureReason(details.reason, details.http_status)],
    ['Download ID', details.download_id],
    ['Job ID', event.jobId],
    ['Snapshot ID', event.snapshotId],
    ['Item ID', details.itemId ?? details.item_id],
  ] as const;
  return <>
    {fields.map(([label, value]) => (
      (typeof value === 'number' || (typeof value === 'string' && value.length > 0)) &&
      <div className="compact-row" key={label}>
        <span className="compact-label">{label}</span>
        <span className="compact-value" style={{ overflowWrap: 'anywhere' }}>{value}</span>
      </div>
    ))}
  </>;
}
