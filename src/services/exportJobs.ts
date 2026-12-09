// Background export-job store. Exports (PST / ZIP / EML / MBOX / Entra / Teams
// chat) are server-side jobs: the API returns a jobId, we poll /jobs/{id} until
// COMPLETED, then hand the artifact URL to the browser's own downloader.
//
// This store lives at module scope — NOT inside a React component — so the poll
// survives route navigation (the user can move across screens while it runs).
// A single <ExportToasts/> mounted at the app root renders progress bottom-right.
// Auth is handled by the global window.fetch interceptor (main.tsx), so plain
// fetch() here is authenticated automatically.
//
// Caveat: closing the browser TAB stops the JS, so the auto-download can't fire
// then — the job still finishes server-side and is re-downloadable from Activity.
import { API } from '../config/api';
import { unavailableAttachmentCount } from '../utils/unavailableAttachments';

export type ExportJobStatus = 'running' | 'ready' | 'failed';

export interface ExportJob {
  id: string;
  label: string;
  status: ExportJobStatus;
  startedAt: number;
  error?: string;
  /** Chat attachments not captured at backup time; > 0 → warning toast. */
  unavailable?: number;
  /** Job ended PARTIAL: the file was produced but some selected items could not be exported. */
  partial?: boolean;
  /** Why it ended PARTIAL: the job's outcome.summary from GET /jobs/{id}. */
  reason?: string;
  /** Queued on the server for a free download slot (GET /jobs/{id} waiting === 'download_slot'). */
  waiting?: boolean;
}

type Listener = () => void;

const jobs = new Map<string, ExportJob>();
// Per-job cancel plumbing kept out of the rendered snapshot.
const cancelUrls = new Map<string, string>(); // server-side cancel endpoint
const stoppers = new Map<string, () => void>(); // client-side stop (e.g. close SSE)
const listeners = new Set<Listener>();
let snapshot: ExportJob[] = [];

function emit() {
  // Rebuild the array reference only on change so useSyncExternalStore is stable.
  snapshot = Array.from(jobs.values());
  listeners.forEach((l) => l());
}

function set(id: string, patch: Partial<ExportJob>) {
  const j = jobs.get(id);
  if (j) {
    Object.assign(j, patch);
    emit();
  }
}

function remove(id: string) {
  const existed = jobs.delete(id);
  cancelUrls.delete(id);
  stoppers.delete(id);
  if (existed) emit();
}

// Hand the artifact to the browser: it streams straight to disk (multi-GB PSTs never sit in tab memory).
// Auth rides on the same HttpOnly cookie as fetch(): the gateway turns it into a Bearer, and a same-tab
// navigation from the app sends it (as the Recovery item-download links already rely on).
function browserDownload(url: string, filename: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

// Poll gap grows with the job's age (~10% of elapsed time, so a long job adds at most ~10% latency), capped.
const MAX_POLL_MS = 30_000;

async function poll(jobId: string, fallbackName: string, intervalMs: number) {
  const started = Date.now();
  // No wall-clock cap: the server job is the truth; stop only on a terminal status or a missing job.
  for (;;) {
    await new Promise((r) => setTimeout(r, Math.min(MAX_POLL_MS, Math.max(intervalMs, (Date.now() - started) / 10))));
    if (!jobs.has(jobId)) return; // cancelled — stop polling
    let job: any;
    try {
      const res = await fetch(`${API.BASE_URL}/jobs/${jobId}`);
      if (res.status === 404) {
        set(jobId, { status: 'failed', error: 'This export no longer exists — check Activity.' });
        return;
      }
      if (!res.ok) continue;
      job = await res.json();
    } catch {
      continue; // transient — keep polling
    }
    if (job.status === 'RUNNING' || job.status === 'PENDING' || job.status === 'QUEUED') {
      const waiting = job.waiting === 'download_slot';
      if (jobs.get(jobId)?.waiting !== waiting) set(jobId, { waiting });
    }
    // PARTIAL: some items failed, the artifact with the rest is still served.
    if (job.status === 'COMPLETED' || job.status === 'PARTIAL') {
      try {
        // Headers only: confirms the server will serve it (an error must not be saved as the file),
        // and names it; the body is dropped unread and the browser fetches it below.
        const dl = await fetch(API.EXPORT.DOWNLOAD(jobId));
        void dl.body?.cancel().catch(() => {});
        if (!dl.ok) throw new Error('Download failed');
        const cd = dl.headers.get('Content-Disposition') || '';
        const m = cd.match(/filename="?([^"]+)"?/i);
        browserDownload(API.EXPORT.DOWNLOAD(jobId), m ? m[1] : fallbackName);
        exportJobs.markReady(jobId, unavailableAttachmentCount(job), job.status === 'PARTIAL', job.outcome?.summary ?? undefined);
      } catch {
        set(jobId, { status: 'failed', error: 'Download failed — try again from Activity.' });
      }
      return;
    }
    if (job.status === 'FAILED' || job.status === 'CANCELLED') {
      if (job.status === 'CANCELLED') remove(jobId);
      else set(jobId, { status: 'failed', error: 'Export failed. Please try again.' });
      return;
    }
  }
}

export const exportJobs = {
  /** Register a just-created export job and begin polling in the background. */
  start(jobId: string, label: string, fallbackName: string, intervalMs = 3000) {
    jobs.set(jobId, { id: jobId, label, status: 'running', startedAt: Date.now() });
    cancelUrls.set(jobId, API.JOBS.CANCEL(jobId));
    emit();
    void poll(jobId, fallbackName, intervalMs);
  },
  /** Register a running job whose completion is driven EXTERNALLY (e.g. the
   *  Teams chat export's SSE stream). The caller downloads the artifact and
   *  then calls markReady/markFailed. `cancelUrl`/`stop` wire up cancellation. */
  track(jobId: string, label: string, opts?: { cancelUrl?: string; stop?: () => void }) {
    jobs.set(jobId, { id: jobId, label, status: 'running', startedAt: Date.now() });
    if (opts?.cancelUrl) cancelUrls.set(jobId, opts.cancelUrl);
    if (opts?.stop) stoppers.set(jobId, opts.stop);
    emit();
  },
  markReady(id: string, unavailable = 0, partial = false, reason?: string) {
    set(id, { status: 'ready', unavailable, partial, reason });
    // Clear the "downloaded" toast; a warning stays until the user dismisses it.
    if (!unavailable && !partial) setTimeout(() => remove(id), 8000);
  },
  markFailed(id: string, error: string) {
    set(id, { status: 'failed', error });
  },
  /** × on a card. Running → cancel the job (server + client); terminal → just
   *  clear the notification. */
  cancel(id: string) {
    const j = jobs.get(id);
    if (!j) return;
    const wasRunning = j.status === 'running';
    const url = cancelUrls.get(id);
    const stop = stoppers.get(id);
    remove(id); // poll aborts on !jobs.has(id); no re-appear from late set()
    if (wasRunning) {
      try { stop?.(); } catch { /* ignore */ }
      if (url) fetch(url, { method: 'POST' }).catch(() => { /* best-effort */ });
    }
  },
  cancelAll() {
    for (const id of Array.from(jobs.keys())) exportJobs.cancel(id);
  },
  subscribe(l: Listener) {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
  getSnapshot() {
    return snapshot;
  },
};
