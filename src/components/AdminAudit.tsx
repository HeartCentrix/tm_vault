import type { AuditItem } from '../services/audit';

function displayChange(change: unknown): string {
  if (!change || typeof change !== 'object') return '';
  const row = change as Record<string, unknown>;
  const fields = Array.isArray(row.fields) ? row.fields.filter(f => typeof f === 'string').join(', ') : '';
  return [row.kind, row.table, row.id, fields].filter(v => typeof v === 'string' && v).join(' · ');
}

export function AdminAudit({ event }: { event: AuditItem }) {
  if (!event.adminOperation) return null;
  let details;
  try {
    details = JSON.parse(event.details || '{}');
  } catch {
    return null;
  }
  const info = details?.admin_change;
  const changes = Array.isArray(info?.changes) ? info.changes.map(displayChange).filter(Boolean) : [];
  const count = Number.isSafeInteger(info?.write_count) && info.write_count >= 0 ? info.write_count : undefined;
  const rows = [
    ['Request', event.adminOperation],
    ['HTTP outcome', [event.outcome, typeof details.status === 'number' && details.status].filter(Boolean).join(' · ')],
    ['Tenant ID', event.tenantId],
    ['Target', typeof details.path === 'string' && details.path],
    ['Committed writes', count ? String(count) : 'No confirmed writes recorded'],
  ];
  return <>
    {rows.map(([label, value]) => value && <div className="compact-row" key={String(label)}>
      <span className="compact-label">{label}</span>
      <span className="compact-value" style={{ overflowWrap: 'anywhere' }}>{value}</span>
    </div>)}
    {changes.length > 0 && <div className="compact-row">
      <span className="compact-label">Changes</span>
      <div className="compact-value" style={{ overflowWrap: 'anywhere', maxHeight: '12rem', overflowY: 'auto' }}>
        {changes.map((line: string, index: number) => <div key={index}>{line}</div>)}
        {count > changes.length && <div>Showing {changes.length} of {count} writes</div>}
      </div>
    </div>}
  </>;
}
