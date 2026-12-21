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
// then. Activity still reports the server outcome and the download deadline.
import { API } from '../config/api';
import { exportFailure } from './exportFailure';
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
  cancelling?: boolean;
  cancelError?: string;
  retryable?: boolean;
  downloading?: boolean;
}

type Listener = () => void;

const jobs = new Map<string, ExportJob>();
// Per-job cancel plumbing kept out of the rendered snapshot.
const cancelUrls = new Map<string, string>(); // server-side cancel endpoint
const stoppers = new Map<string, () => void>(); // client-side stop (e.g. close SSE)
const requests = new Map<string, AbortController>();
interface Delivery {
  fallbackName: string;
  unavailable: number;
  partial?: boolean;
  reason?: string;
}
const deliveries = new Map<string, Delivery>();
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
    if (j.status !== 'running') {
      j.cancelling = false;
      j.cancelError = undefined;
    }
    emit();
  }
}

function remove(id: string) {
  requests.get(id)?.abort();
  requests.delete(id);
  deliveries.delete(id);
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
  try { a.click(); } finally { document.body.removeChild(a); }
}

function downloadError(status: number) {
  switch (status) {
    case 401: return 'Sign in again to download the export.';
    case 403: return 'You do not have permission to download this export.';
    case 404: return 'Export file unavailable. Create a new export.';
    case 410: return 'Export expired. Create a new export.';
    case 422: return 'Export produced no file. Check Activity for failed items.';
    case 200: return 'Unexpected download response. Check your session and try again.';
    default: return 'Download failed. Check your connection and try again.';
  }
}

async function deliver(id: string, file: Delivery) {
  const request = new AbortController();
  requests.get(id)?.abort();
  requests.set(id, request);
  const { signal } = request;
  deliveries.set(id, file);
  set(id, { status: 'running', downloading: true, retryable: false, error: undefined });
  let failure = 0;
  try {
    // All current workers (including chat) publish the authenticated
    // job-service route. Never navigate to a raw URL from a progress event.
    const url = API.EXPORT.DOWNLOAD(id);
    const response = await fetch(url + '?probe=true', { signal, cache: 'no-store' });
    void response.body?.cancel().catch(() => {});
    if (signal.aborted || !exportJobs.canDownload(id)) return;
    const disposition = response.headers.get('Content-Disposition') || '';
    if (response.status !== 200 || !/^attachment(?:;|$)/i.test(disposition)) {
      failure = response.status;
      throw new Error('File unavailable');
    }
    const name = disposition.match(/filename="?([^";]+)"?/i)?.[1];
    browserDownload(url, name || file.fallbackName);
    deliveries.delete(id);
    exportJobs.markReady(id, file.unavailable, file.partial, file.reason);
  } catch {
    if (signal.aborted) return;
    const retryable = !failure || failure >= 500 || [408, 429].includes(failure);
    if (!retryable) deliveries.delete(id);
    set(id, { status: 'failed', downloading: false, retryable, error: downloadError(failure) });
  }
}

// Poll gap grows with the job's age (~10% of elapsed time, so a long job adds at most ~10% latency), capped.
const MAX_POLL_MS = 30_000;

async function poll(jobId: string, fallbackName: string, intervalMs: number) {
  const started = Date.now();
  const request = new AbortController();
  requests.get(jobId)?.abort();
  requests.set(jobId, request);
  const { signal } = request;
  // No wall-clock cap: the server job is the truth; stop only on a terminal status or a missing job.
  for (;;) {
    await new Promise((r) => setTimeout(r, Math.min(MAX_POLL_MS, Math.max(intervalMs, (Date.now() - started) / 10))));
    if (signal.aborted || !jobs.has(jobId)) return;
    let job: { status: string; waiting?: string; exportExpired?: boolean; outcome?: { summary?: string; diagnostic?: string } };
    try {
      const res = await fetch(`${API.BASE_URL}/jobs/${jobId}`, { signal });
      if (signal.aborted) return;
      if (res.status === 401 || res.status === 403) {
        set(jobId, { status: 'failed', error: downloadError(res.status) });
        return;
      }
      if (res.status === 404) {
        set(jobId, { status: 'failed', error: 'This export no longer exists — check Activity.' });
        return;
      }
      if (!res.ok) continue;
      job = await res.json();
    } catch {
      if (signal.aborted) return;
      continue; // transient — keep polling
    }
    if (signal.aborted) return;
    if (job.status === 'CANCELLING') {
      set(jobId, { cancelling: true });
      continue;
    }
    if (job.status === 'RUNNING' || job.status === 'PENDING' || job.status === 'QUEUED') {
      const waiting = job.waiting === 'download_slot';
      if (jobs.get(jobId)?.waiting !== waiting) set(jobId, { waiting });
    }
    // PARTIAL: some items failed, the artifact with the rest is still served.
    if (job.status === 'COMPLETED' || job.status === 'PARTIAL') {
      if (!exportJobs.canDownload(jobId)) {
        finishedDuringCancel(jobId);
        return;
      }
      if (job.exportExpired) {
        set(jobId, { status: 'failed', error: downloadError(410), retryable: false });
        return;
      }
      return deliver(jobId, {
        fallbackName, unavailable: unavailableAttachmentCount(job),
        partial: job.status === 'PARTIAL', reason: job.outcome?.summary ?? undefined,
      });
    }
    if (job.status === 'FAILED' || job.status === 'CANCELLED') {
      if (job.status === 'CANCELLED') remove(jobId);
      else set(jobId, { status: 'failed', error: exportFailure(job.outcome?.diagnostic, jobId), retryable: false });
      return;
    }
  }
}

function finishedDuringCancel(id: string) {
  set(id, { status: 'failed', cancelling: false, error: 'Export already finished. Check Activity for the result.' });
}

export const exportJobs = {
  downloadChat(id: string, result: unknown) {
    if (!exportJobs.canDownload(id) || deliveries.has(id)) return;
    return deliver(id, {
      fallbackName: `teams-chat-${id.slice(0, 8)}.zip`, unavailable: unavailableAttachmentCount(result),
    });
  },
  retryDownload(id: string) {
    const file = deliveries.get(id);
    if (file && jobs.get(id)?.retryable) return deliver(id, file);
  },
  canDownload(id: string) {
    const job = jobs.get(id);
    return job?.status === 'running' && !job.cancelling && !job.cancelError;
  },
  dismissCancelError(id: string) {
    if (jobs.get(id)?.cancelError) remove(id);
  },
  markCancelled(id: string) {
    remove(id);
  },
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
    if (!exportJobs.canDownload(id)) return;
    set(id, { status: 'ready', downloading: false, unavailable, partial, reason });
    // Clear the "downloaded" toast; a warning stays until the user dismisses it.
    if (!unavailable && !partial) setTimeout(() => remove(id), 8000);
  },
  markFailed(id: string, error: string) {
    if (exportJobs.canDownload(id)) set(id, { status: 'failed', error });
  },
  /** × on a card. Running → cancel the job (server + client); terminal → just
   *  clear the notification. */
  async cancel(id: string): Promise<boolean> {
    const job = jobs.get(id);
    if (!job || job.cancelling) return true;
    const url = cancelUrls.get(id);
    if (job.status !== 'running' || !url) {
      remove(id);
      return true;
    }
    // Suppress both the in-flight header probe and external completion
    // callbacks before waiting for the server. A retry only repeats the POST.
    set(id, { cancelling: true, cancelError: undefined });
    requests.get(id)?.abort();
    try { stoppers.get(id)?.(); } catch { /* late callbacks are guarded */ }
    stoppers.delete(id);
    try {
      const response = await fetch(url, { method: 'POST' });
      if (jobs.get(id) !== job) return true;
      if (response.status === 409) {
        finishedDuringCancel(id);
        return false;
      }
      if (!response.ok) throw new Error('Cancellation rejected');
      if (response.status === 202) {
        const state = (await response.json().catch(() => null))?.status;
        if (jobs.get(id) !== job) return true;
        if (['COMPLETED', 'PARTIAL', 'FAILED'].includes(state)) {
          finishedDuringCancel(id);
          return false;
        }
        if (state !== 'CANCELLED') {
          void poll(id, '', 2000);
          return true;
        }
      }
      remove(id);
      return true;
    } catch {
      if (jobs.get(id) === job) set(id, { cancelling: false, cancelError: 'Could not confirm cancellation. Retry or check Activity.' });
      return false;
    }
  },
  cancelAll() {
    for (const job of jobs.values()) {
      if (job.status === 'running') void exportJobs.cancel(job.id);
    }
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
