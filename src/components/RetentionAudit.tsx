import type { AuditItem } from '../services/audit';
import { retentionActions } from '../services/retentionActions';

function count(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? String(value) : undefined;
}

function text(value: unknown) {
  return typeof value === 'string' && value ? value : undefined;
}

export function RetentionAudit({ event, onRun }: { event: AuditItem; onRun: (id: string) => void }) {
  if (!Object.hasOwn(retentionActions, event.operation)) return null;
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(event.details || '{}') ?? {};
  } catch {
    // Old events may have only the action and snapshot ID.
  }
  const run = text(data.run_id);
  const summary = event.operation === 'RETENTION_RUN';
  const rule = (data.rule ?? {}) as Record<string, unknown>;
  const gfs = data.retention_mode === 'GFS';
  const flat = data.retention_mode === 'FLAT' || data.retention_mode === 'HYBRID';
  const rows = [
    ['Outcome', event.outcome], ['Tenant ID', event.tenantId], ['Run ID', run],
    ['Snapshot ID', event.snapshotId], ['Policy', text(data.policy_name)], ['Policy ID', text(data.policy_id)],
    ['Rule', text(data.retention_mode)], ['Reason', text(data.reason)],
    [summary ? 'Run start (UTC)' : 'Snapshot start (UTC)', text(data.started_at)],
    ['Snapshot type', text(data.snapshot_type)], ['Snapshot status', text(data.snapshot_status)],
    ['Retention days', flat && count(rule.retention_days)],
    ['Hot days', flat && !rule.retention_days && count(rule.retention_hot_days)],
    ['Cool days', flat && !rule.retention_days && count(rule.retention_cool_days)],
    ['Archive days', flat && !rule.retention_days && count(rule.retention_archive_days)],
    ['Daily points', gfs && count(rule.gfs_daily_count)],
    ['Weekly points', gfs && count(rule.gfs_weekly_count)],
    ['Monthly points', gfs && count(rule.gfs_monthly_count)],
    ['Yearly points', gfs && count(rule.gfs_yearly_count)],
    ['Archived resource rule', text(rule.archived_retention_mode)],
    ['Archived resource days', rule.archived_retention_mode === 'CUSTOM' && count(rule.archived_retention_days)],
    ['Item count', count(data.item_count)], ['Bytes', count(data.bytes_total)],
    ['Item basis', text(data.basis)], ['Item cutoff (UTC)', text(data.cutoff_utc)],
    ['Item retention days', count(rule.item_retention_days)],
    ['Resources checked', count(data.checked_resources)], ['Held or locked', count(data.held)],
    ['Without policy', count(data.without_policy)], ['Unsupported rules', count(data.unsupported_resources)],
    ['Invalid item rules', count(data.invalid_item_rules)], ['Deferred snapshots', count(data.deferred_snapshots)],
    ['Deferred item resources', count(data.deferred_item_resources)],
    ['Deferred chat resources', count(data.deferred_catalogue_resources)],
    ['Snapshots retained', count(data.kept_snapshots)],
    ['Snapshots deleted', count(data.deleted_snapshots)], ['Items expired', count(data.expired_items)],
    ['Would delete snapshots', count(data.would_delete)], ['Would expire items', count(data.would_expire_items)],
  ];
  return <>
    {data.dry_run === true && <strong>Dry run. No snapshots or items were removed.</strong>}
    {data.no_policies === true && <strong>No retention policy was configured.</strong>}
    {data.committed_batches_only === true && <strong>Run failed. Counts cover previously committed batches only.</strong>}
    {rows.map(([label, value]) => value && <div className="compact-row" key={String(label)}>
      <span className="compact-label">{label}</span>
      <span className="compact-value" style={{ overflowWrap: 'anywhere' }}>{value}</span>
    </div>)}
    {run && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(run) &&
      <button className="view-raw-btn-compact" onClick={() => onRun(run)}>View all events for this run</button>}
  </>;
}
