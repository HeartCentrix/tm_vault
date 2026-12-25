export interface ProtectedSizeStats {
  total?: string | null;
  totalBytes?: number | null;
  oneDayChange?: string | null;
  sevenDayChange?: string | null;
  oneMonthChange?: string | null;
  allTimeTotal?: string | null;
  dailyData?: { date: string; bytes: number }[];
  dailyGrowthBytes?: number | null;
  projectedBytes1y?: number | null;
  projectedBytes3y?: number | null;
  partial?: boolean;
  stale?: boolean;
  freshness?: string;
  asOf?: string | null;
  freshCount?: number;
  staleCount?: number;
  missingCount?: number;
  eligibleCount?: number;
  initializingScope?: boolean;
  historyPartial?: boolean;
}

export function sizeNeedsRefresh(stats: ProtectedSizeStats): boolean {
  return Boolean(stats.partial || stats.stale || stats.initializingScope ||
    (stats.freshness && stats.freshness !== 'fresh') || stats.historyPartial);
}

export function sizeHeadline(stats: ProtectedSizeStats): string {
  return stats.total && stats.total !== 'Calculating' ? stats.total : 'Calculating…';
}

export function sizeProjectionAllowed(stats: ProtectedSizeStats): boolean {
  return typeof stats.totalBytes === 'number' && Number.isFinite(stats.totalBytes) && !sizeNeedsRefresh(stats);
}
