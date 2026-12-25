import { expect, it } from 'vitest';
import { actionPoint, pointLabel, pointTimeline } from './recoveryPoint';

const latest = { snapshotId: 'current', childResourceId: 'mail', createdAt: '2026-11-01T10:00:00Z', itemCount: 0, bytesTotal: 0 };
const old = { id: 'chosen', resourceId: 'mail', createdAt: '2026-10-01T18:45:00', status: 'COMPLETED', size: 1, type: 'FULL', itemCount: 2 };
const sibling = { ...old, id: 'other', resourceId: 'calendar' };

it('keeps equal-time points distinct and makes an omitted current point selectable', () => {
  const history = [{ ...old, id: 'same-time' }, sibling, old];
  const timeline = pointTimeline(history, latest);
  expect(timeline.map(s => s.id)).toEqual(['same-time', 'chosen', 'current']);
  expect(actionPoint(old.id, timeline, latest)).toEqual({ id: old.id, date: old.createdAt });
  expect(actionPoint(latest.snapshotId, timeline, latest)).toEqual({ id: latest.snapshotId, date: latest.createdAt });
  expect(actionPoint(sibling.id, history, latest)).toBeUndefined();
  expect(actionPoint('expired', history, latest)).toBeUndefined();
  expect(actionPoint(old.id, [{ ...old, status: 'FAILED' }], latest)).toBeUndefined();
  expect(history).toHaveLength(3);
});

it('uses the archive date with its ID and never sends the primary ID for a missing archive', () => {
  const archive = { ...latest, snapshotId: 'archive-point', childResourceId: 'archive' };
  expect(actionPoint(old.id, [old], archive, true)).toEqual({ id: 'archive-point', date: latest.createdAt });
  expect(actionPoint(old.id, [old], null, true)).toBeUndefined();
  expect(actionPoint(old.id, [old])).toEqual({ id: old.id, date: old.createdAt });
});

it('reads naive backend timestamps as UTC and respects explicit offsets', () => {
  expect(pointLabel(old.createdAt)).toBe(pointLabel('2026-10-02T00:15:00+05:30'));
  expect(pointLabel('invalid')).toBe('');
});
