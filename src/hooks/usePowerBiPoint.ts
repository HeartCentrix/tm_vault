import { useEffect, useState } from 'react';
import { SnapshotService, type SnapshotItemDetail } from '../services/snapshot';
import { walkAllPages } from '../utils/folderWalk';

interface WorkspacePoint {
  id: string;
  items: SnapshotItemDetail[];
  error?: string;
}

// A workspace point includes unchanged artifacts from earlier incremental backups.
// /files only lists physical rows, while /items assembles the selected version.
export function usePowerBiPoint(id?: string) {
  const [point, setPoint] = useState<WorkspacePoint>();
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    walkAllPages((page, size) => SnapshotService.listPointItems(id, page, size, controller.signal), 1000)
      .then(items => {
        if (!controller.signal.aborted) setPoint({ id, items });
      })
      .catch(() => {
        if (!controller.signal.aborted) setPoint({ id, items: [], error: 'Could not load this workspace version.' });
      });
    return () => controller.abort();
  }, [id]);
  return id && point?.id === id ? point : undefined;
}

export function canRestoreArtifact(item: SnapshotItemDetail) {
  return item.itemType.startsWith('POWER_BI_') && !item.isDeleted
    && !!item.blobPath && item.metadata?.restore_supported === true;
}
