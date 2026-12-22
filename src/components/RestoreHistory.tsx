import { useCallback, useRef, useState } from 'react';
import { useRequest } from '../hooks/useRequest';
import { RestoreService } from '../services/restore';
import { fmtLocalDate, fmtLocalTime } from '../utils/datetime';
import { LoadingState, Pagination } from './PageControls';
import './RestoreHistory.css';

function HistoryPage({ tenantId }: { tenantId: string }) {
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const load = useCallback((signal: AbortSignal) =>
    RestoreService.getRestoreHistory(page, 20, tenantId, signal), [tenantId, page]);
  const { data, error, loading } = useRequest(load, revision);

  if (loading) return <LoadingState message="Loading restore history…" />;
  if (error || !data) return (
    <p role="alert">{error || 'History unavailable.'} <button type="button"
      onClick={() => setRevision(n => n + 1)}>Retry</button></p>
  );
  return (
    <>
      {data.content.length ? (
        <table>
          <caption>{data.totalElements} visible restore jobs</caption>
          <thead><tr><th>Started</th><th>Mode</th><th>Status</th><th>Job ID</th></tr></thead>
          <tbody>{data.content.map(job => (
            <tr key={job.id}>
              <td>{fmtLocalDate(job.createdAt)} {fmtLocalTime(job.createdAt)}</td>
              <td>{job.restoreType?.replaceAll('_', ' ') || 'Unknown'}</td>
              <td>{job.status}</td>
              <td>{job.id}</td>
            </tr>
          ))}</tbody>
        </table>
      ) : <p role="status">No restores on this page.</p>}
      {(data.totalPages > 1 || page > 1) && (
        <Pagination label="Restore history" page={page} totalPages={data.totalPages} onPageChange={setPage} />
      )}
    </>
  );
}

export default function RestoreHistory({ tenantId }: { tenantId: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="history-open" aria-haspopup="dialog" onClick={() => {
        dialog.current?.showModal();
        setOpen(true);
      }}>Restore history</button>
      <dialog className="restore-history" ref={dialog} aria-labelledby="history-title" onClose={() => setOpen(false)}>
        <header>
          <h2 id="history-title">Tenant restore history</h2>
          <button type="button" onClick={() => dialog.current?.close()}>Close</button>
        </header>
        <p>Downloads and exports appear in Activity.</p>
        {open && <HistoryPage tenantId={tenantId} />}
      </dialog>
    </>
  );
}
