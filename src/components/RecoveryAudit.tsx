import type { AuditItem } from '../services/audit';

export const recoveryActions: Record<string, string> = {
  RESTORE_TRIGGERED: 'Restore requested',
  RESTORE_RUNNING: 'Restore started',
  RESTORE_COMPLETED: 'Restore completed',
  RESTORE_FAILED: 'Restore failed',
  RESTORE_CANCELLED: 'Restore cancelled',
  RESTORE_PROVIDER_FINISHED: 'Azure result after cancellation',
};

export function RecoveryAudit({ event }: { event: AuditItem }) {
  if (!Object.hasOwn(recoveryActions, event.operation)) return null;
  const fields = [
    ['Outcome', event.outcome?.replaceAll('_', ' ')],
    ['Recovery mode', event.recoveryMode],
    ['Job ID', event.jobId],
    ['Snapshot ID', event.snapshotId],
  ];
  return <>
    {fields.map(([label, value]) => value && (
      <div className="compact-row" key={label}>
        <span className="compact-label">{label}</span>
        <span className="compact-value" style={{ overflowWrap: 'anywhere' }}>{value}</span>
      </div>
    ))}
    {event.operation === 'RESTORE_CANCELLED' && event.providerMayContinue && (
      <p>TM Vault cancelled the job. The Azure operation may still be running.</p>
    )}
    {event.operation === 'RESTORE_FAILED' && event.providerMayContinue && (
      <p>The worker was interrupted. Verify the Azure operation before retrying.</p>
    )}
    {event.operation === 'RESTORE_PROVIDER_FINISHED' && (
      <p>{event.outcome === 'CANCELLED'
        ? 'The Azure operation was skipped.'
        : 'Azure reported this outcome after TM Vault cancelled the job.'}</p>
    )}
  </>;
}
