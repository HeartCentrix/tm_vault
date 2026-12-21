import { sizeNeedsRefresh, type ProtectedSizeStats } from '../services/backupSize';
import './BackupSizeFreshness.css';

export function BackupSizeFreshness({ stats }: { stats: ProtectedSizeStats }) {
  const pending = sizeNeedsRefresh(stats);
  const hasValue = Boolean(stats.total && stats.total !== 'Calculating');
  const incomplete = Boolean(stats.partial || stats.initializingScope || stats.missingCount);
  const stamp = stats.asOf ? new Date(stats.asOf) : null;
  const validStamp = stamp && Number.isFinite(stamp.getTime());
  let label = 'Up to date';
  if (!hasValue) label = 'Calculating backup size';
  else if (incomplete) label = 'Partial last-known total';
  else if (pending) label = 'Updating backup size';
  // Older deployments do not supply freshness fields; keep their complete display compatible.
  if (!stats.freshness && !stats.partial && !stats.stale && !stats.historyPartial) return null;
  return <div className={`backup-size-freshness${pending ? ' updating' : ''}`} role="status" aria-live="polite">
    <span>{label}</span>
    {stats.eligibleCount != null && stats.freshCount != null && pending &&
      <span>{stats.freshCount} of {stats.eligibleCount} resources up to date</span>}
    {hasValue && validStamp && <span>Includes results calculated <time dateTime={stats.asOf!}>{stamp.toLocaleString()}</time></span>}
    {stats.historyPartial && <span>Recent captured volume is temporarily unavailable.</span>}
  </div>;
}
