import type { AuditItem } from '../services/audit';
import { exportActions, recoveryActions } from '../services/recoveryActions';

function count(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? String(value) : undefined;
}

export function RecoveryAudit({ event }: { event: AuditItem }) {
  const exporting = Object.hasOwn(exportActions, event.operation);
  if (!exporting && !Object.hasOwn(recoveryActions, event.operation)) return null;
  let details: Record<string, unknown> = {};
  try {
    details = JSON.parse(event.details || '{}') ?? {};
  } catch {
    // Historical records can contain free text.
  }
  const azure = Boolean(event.recoveryMode || event.object_type?.startsWith('AZURE_'));
  const mode = typeof details.restore_type === 'string' ? details.restore_type.replaceAll('_', ' ') : undefined;
  const fields = [
    ['Outcome', event.outcome?.replaceAll('_', ' ')],
    [exporting ? 'Export type' : 'Recovery mode', event.recoveryMode ?? mode],
    ['Job ID', event.jobId],
    ['Snapshot ID', event.snapshotId],
    ['Destination resource ID', typeof details.destination_resource_id === 'string' && details.destination_resource_id],
    ['Snapshots', count(details.snapshot_count)],
    ['Selected folders', count(details.folder_count)],
    ['Explicitly selected items', count(details.item_count)],
    ['Restored', count(details.restored_count)],
    ['Exported', count(details.exported_count)],
    ['Unavailable attachments', count(details.unavailable_attachment_count)],
    ['Failed', count(details.failed_count)],
  ];
  return <>
    {fields.map(([label, value]) => value && (
      <div className="compact-row" key={String(label)}>
        <span className="compact-label">{label}</span>
        <span className="compact-value" style={{ overflowWrap: 'anywhere' }}>{value}</span>
      </div>
    ))}
    {event.operation === 'RESTORE_CANCELLED' && event.providerMayContinue && (
      <p>{azure ? 'TM Vault cancelled the job. The Azure operation may still be running.'
        : 'TM Vault cancelled the job. Check Microsoft 365 for changes already in progress.'}</p>
    )}
    {event.operation.endsWith('_FAILED') && details.stage === 'dispatch' && (
      <p>TM Vault could not queue this {exporting ? 'export' : 'recovery'}.</p>
    )}
    {event.operation === 'RESTORE_FAILED' && event.providerMayContinue && (
      <p>The worker was interrupted. Verify the {azure ? 'Azure' : 'Microsoft 365'} operation before retrying.</p>
    )}
    {event.operation === 'RESTORE_PROVIDER_FINISHED' && (
      <p>{event.outcome === 'CANCELLED'
        ? 'The Azure operation was skipped.'
        : 'Azure reported this outcome after TM Vault cancelled the job.'}</p>
    )}
  </>;
}
