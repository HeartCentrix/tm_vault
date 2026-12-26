import { useEffect, useEffectEvent } from 'react';
import type { RecoveryItem } from '../services/recovery';
import { SnapshotService } from '../services/snapshot';
import { archiveState } from '../utils/archiveItem';

const AT_ONCE = 10;
const FIRST_MS = 5_000;
const SLOWEST_MS = 60_000;

/** While archive rows on the page are still being converted, look a few of them up and report the finished ones,
 *  the opened one first. Single rows, not the list: a converted item gets its own date and may move to another
 *  page, and every read of the list queues the conversion again. */
export function useArchiveUpdates(rows: RecoveryItem[], openId: string | undefined, onDone: (done: Map<string, RecoveryItem>) => void) {
  const waiting = rows.some(row => archiveState(row) === 'converting');

  const check = useEffectEvent(async (round: number) => {
    const open = rows.filter(row => archiveState(row) === 'converting');
    const start = open.length ? (round * AT_ONCE) % open.length : 0;
    const turn = [...open.filter(row => row.id === openId), ...open.slice(start), ...open.slice(0, start)];
    const found = await Promise.all([...new Set(turn)].slice(0, AT_ONCE).map(async row => {
      const now = await SnapshotService.getItemDetail(row.snapshotId, row.id).catch(() => null);
      return now && archiveState(now) !== 'converting' ? { ...row, name: now.name, metadata: { ...row.metadata, ...now.metadata } } : null;
    }));
    return new Map(found.filter(row => row !== null).map(row => [row.id, row]));
  });
  const report = useEffectEvent(onDone);

  useEffect(() => {
    if (!waiting) return;
    let live = true;
    let wait = FIRST_MS;
    let round = 0;
    let timer = setTimeout(tick, wait);
    async function tick() {
      const done = document.hidden ? new Map() : await check(round++);
      if (!live) return;
      if (done.size) report(done);
      wait = done.size ? FIRST_MS : Math.min(wait * 2, SLOWEST_MS);
      timer = setTimeout(tick, wait);
    }
    return () => { live = false; clearTimeout(timer); };
  }, [waiting, rows.length, openId]);
}
