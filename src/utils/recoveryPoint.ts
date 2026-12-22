import type { ContentSnapshotEntry, SnapshotItem } from '../services/snapshot';
import { fmtLocal } from './datetime';

export function pointLabel(timestamp?: string | null) {
  return fmtLocal(timestamp, {
    month: 'short', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit', hour12: true,
  });
}

// The resolver can include a zero-item point omitted from the history page.
export function pointTimeline(history: SnapshotItem[], entry?: ContentSnapshotEntry | null) {
  if (!entry?.childResourceId) return history;
  const timeline = history.filter(s => s.resourceId === entry.childResourceId || s.id === entry.snapshotId);
  if (!timeline.some(s => s.id === entry.snapshotId)) {
    timeline.push({
      id: entry.snapshotId, resourceId: entry.childResourceId, createdAt: entry.createdAt ?? '',
      itemCount: entry.itemCount, size: entry.bytesTotal, status: 'COMPLETED', type: '',
    });
  }
  return timeline;
}

// Archive navigation uses its separate child snapshot. Otherwise a point
// explicitly picked on this tab takes precedence over the resolver default.
export function actionPoint(selectedId: string, timeline: SnapshotItem[], entry?: ContentSnapshotEntry | null,
                            archive = false) {
  if (archive) return entry ? { id: entry.snapshotId, date: entry.createdAt ?? undefined } : undefined;
  // Stale or missing IDs must never redirect a restore to another version.
  const chosen = timeline.find(s => s.id === selectedId && s.status?.toUpperCase() === 'COMPLETED'
    && (!entry || s.resourceId === entry.childResourceId || s.id === entry.snapshotId));
  if (!chosen) return undefined;
  return { id: chosen.id, date: chosen.createdAt || (entry?.snapshotId === chosen.id ? entry.createdAt : null) || undefined };
}
