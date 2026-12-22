import { LoadingState } from '../../components/PageControls';
import { API } from '../../config/api';
import { usePowerBiPoint, canRestoreArtifact } from '../../hooks/usePowerBiPoint';
import { fmtLocalDate } from '../../utils/datetime';
import { odFileIcon } from './fileIcons';
import { bytesToSize } from './shared';

export function PowerBiFilesView({
  snapshotId, point, selectedItems, onToggleItem, onSelectAll,
}: {
  snapshotId?: string;
  point: ReturnType<typeof usePowerBiPoint>;
  selectedItems: Set<string>;
  onToggleItem: (id: string) => void;
  onSelectAll: (ids: string[], checked: boolean) => void;
}) {
  if (!snapshotId) return <div className="pbi-empty">No completed backup for this resource yet.</div>;
  const items = point?.items ?? [];
  const loading = !point;
  const error = point?.error;
  const available = items.filter(item => item.blobPath && !item.isDeleted);
  const allChecked = available.length > 0 && available.every(i => selectedItems.has(i.id));

  return (
    <div className="pbi-files">
      <div className="content-type-tabs">
        <button className="content-tab active">
          Files
          {items.length > 0 && <span className="content-tab-count">{items.length.toLocaleString()}</span>}
        </button>
      </div>

      <div className="pbi-files-panel">
        {loading ? (
          <LoadingState message="Loading files..." />
        ) : error ? (
          <div className="pbi-empty"><p>{error}</p></div>
        ) : items.length === 0 ? (
          <div className="pbi-empty"><p>No files captured in this snapshot.</p></div>
        ) : (
          <div className="od-table">
            <div className="od-table-head pbi-head">
              <div className="od-th od-th-check">
                <input
                  type="checkbox"
                  disabled={!available.length} aria-label="Select all workspace files" checked={allChecked}
                  onChange={e => onSelectAll(available.map(i => i.id), e.target.checked)}
                />
              </div>
              <div className="od-th od-th-name">Name</div>
              <div className="od-th">Type</div>
              <div className="od-th od-th-size">Size</div>
              <div className="od-th od-th-modified">Captured at</div>
            </div>
            <div className="od-table-body">
              {items.map((item) => {
                const hasBlob = !!item.blobPath && !item.isDeleted;
                const size = item.contentSize || 0;
                const typeLabel = (item.itemType || '').replace(/^POWER_BI_/, '').toLowerCase();
                return (
                  <div
                    key={item.id}
                    className={`od-row od-row-file pbi-row${selectedItems.has(item.id) ? ' selected' : ''}`}
                  >
                    <div className="od-td od-td-check" onClick={e => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={`Select ${item.name}`} disabled={!hasBlob} checked={selectedItems.has(item.id)}
                        onChange={() => onToggleItem(item.id)}
                      />
                    </div>
                    <div className="od-td od-td-name" title={item.name}>
                      {hasBlob ? (
                        <a
                          className="od-row-link"
                          href={API.SNAPSHOTS.ITEM_CONTENT_DOWNLOAD(snapshotId, item.id)}
                          download={item.name || undefined}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={e => e.stopPropagation()}
                          title={`Download ${item.name}`}
                        >
                          <span className="od-row-icon" aria-hidden>{odFileIcon(item.name || '')}</span>
                          <span className="od-row-name">{item.name}</span>
                        </a>
                      ) : (
                        <>
                          <span className="od-row-icon" aria-hidden>{odFileIcon(item.name || '')}</span>
                          <span className="od-row-name">{item.name}</span>
                          <span className="od-row-tag">metadata only</span>
                        </>
                      )}
                      {hasBlob && !canRestoreArtifact(item) && <span className="od-row-tag">Download only</span>}
                    </div>
                    <div className="od-td pbi-type">{typeLabel || '—'}</div>
                    <div className="od-td od-td-size">{size ? bytesToSize(size) : '—'}</div>
                    <div className="od-td od-td-modified">
                      {item.createdAt ? fmtLocalDate(item.createdAt, { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
