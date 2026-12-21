import { exportJobs } from './exportJobs';
import { API } from '../config/api';
import { collectIncompleteResourceIds, RETRY_DISPATCH_LIMIT } from '../utils/retryEligibility';
import { copyWorkProgress } from '../utils/copyWorkProgress';

export interface CopyWorkSummary {
  state: string;
  pending_tasks?: number;
  committed_rows?: number;
  committed_bytes?: number;
  failed_tasks?: number;
  gap_counts?: Record<string, number>;
}

export interface ProviderWorkSummary {
  state: string;
  pending_leaves?: number;
  pending_units?: number;
  completed_units?: number;
  failed_units?: number;
  next_eligible_at?: string | null;
}

export interface ActivityItem {
  exportExpired?: boolean;
  exportExpiresAt?: string;
  id: string;
  jobIds?: string[];
  start_time: string;
  operation: string;
  object: string;
  status: 'Done' | 'In Progress' | 'Failed' | 'Canceled' | 'Warning' | 'Partial' | 'Expired';
  finish_time: string;
  details?: string;
  data_backed_up?: number;
  total_data?: number;
  batchId?: string;
  phase?: 'discovering' | 'urgent' | 'heavy' | 'in_progress' | 'done';
  progress_pct?: number;
  cancellable?: boolean;
  counts?: {
    total: number;
    done: number;
    partial: number;
    failed: number;
    in_progress: number;
    queued: number;
  };
  warnings?: { partial?: number; failed?: number; skipped_no_license?: number; sample?: string } | null;
  actorEmail?: string | null;
  batchSource?: 'manual_bulk' | 'manual_user' | 'scheduler';
  progressPct?: number;
  bytesDone?: number;
  bytesExpected?: number | null;
  copy_work?: CopyWorkSummary | null;
  provider_work?: ProviderWorkSummary | null;
  /** EXPORT rows: chat attachments not captured at backup time (absent = 0). */
  unavailable_attachment_count?: number;
}

export interface ArchiveGaps {
  items: { kind: string; count: number; top_paths: { path: string; count: number }[] }[];
  folders: { kind: string; status: string | null; count: number; paths: string[] }[];
}

export interface ChatGap { chatId: string; name?: string | null; reason?: string | null }

export interface ChatGaps {
  incompleteCount: number;
  incomplete: ChatGap[];
  incompleteTotal: number;
  inaccessible: ChatGap[];
  inaccessibleTotal: number;
  exportFallback: ChatGap[];
  exportFallbackTotal: number;
}

export interface BatchChildResource {
  resourceId: string;
  displayName: string;
  type: string;
  tier: 1 | 2;
  snapshotId?: string;
  status?: string;
  // itemCount / bytesAdded are scoped to THE batch clicked, not
  // "current vault state". bytesTotal carries the cumulative size so
  // the UI can show both "added this run" and "total in vault".
  itemCount?: number;
  // Lifetime retained inventory for this resource. Useful as context
  // ("0 added this run / 29 092 in vault") so a clean no-op
  // incremental doesn't get mis-read as "we re-fetched everything."
  itemCountTotal?: number;
  bytesAdded?: number;
  bytesTotal?: number;
  partitions?: { total: number; done: number; pending: number; failed: number };
  // Set when the workload was skipped for lack of an M365 license (status
  // === 'SKIPPED_NO_LICENSE'). licenseHint names the missing service.
  skippedNoLicense?: boolean;
  licenseHint?: string | null;
  // Why the resource ended PARTIAL or FAILED (snapshot failure reason); set only then.
  reason?: string;
  // The breakdown behind `reason` (PARTIAL/FAILED only): archive gaps per kind with top folders,
  // and chats with their own reason (lists capped server-side; *Total = full length).
  archiveGaps?: ArchiveGaps;
  chatGaps?: ChatGaps;
  // Mail: attachments given up on, by why (bodies are stored; any status).
  attachmentsSkipped?: Record<string, number>;
  // No earlier settled backup of this resource: everything was read (Full). Set only with a snapshot.
  firstBackup?: boolean;
  // USER_CHATS: the worker finished listing the user's chats.
  chatListDone?: boolean;
  children?: BatchChildResource[];
}

export interface BatchChildren {
  batchId: string;
  resources: BatchChildResource[];
}

export interface ActivityListParams {
  silent?: boolean;
  tenantId?: string;
  serviceType?: 'm365' | 'azure';
  startDate?: string;
  endDate?: string;
  operation?: string;
  status?: string;
  page?: number;
  size?: number;
}

export interface ActivityListResponse {
  total_capped?: boolean;
  backup_rollup_timed_out?: boolean;
  items: ActivityItem[];
  total: number;
  page: number;
  size: number;
  has_more: boolean;
}

export function activityNotice(result: Pick<ActivityListResponse, 'total_capped' | 'backup_rollup_timed_out'>) {
  return [
    result.backup_rollup_timed_out && 'Backup rows timed out. Refresh to retry.',
    result.total_capped && 'Activity reached its scan limit. Narrow the date range to see older records.',
  ].filter(Boolean).join(' ');
}

export async function getActivities(
  params?: ActivityListParams,
  signal?: AbortSignal,
): Promise<ActivityListResponse> {
  let url = API.ACTIVITY.LIST;
  const queryParams = new URLSearchParams();

  if (params?.silent) queryParams.set('_silent', '1');
  if (params?.tenantId) queryParams.append('tenantId', params.tenantId);
  if (params?.serviceType) queryParams.append('serviceType', params.serviceType);
  if (params?.startDate) queryParams.append('start_date', params.startDate);
  if (params?.endDate) queryParams.append('end_date', params.endDate);
  if (params?.operation) queryParams.append('operation', params.operation);
  if (params?.status) queryParams.append('status', params.status);
  if (params?.page) queryParams.append('page', params.page.toString());
  if (params?.size) queryParams.append('size', params.size.toString());

  const queryString = queryParams.toString();
  if (queryString) url += `?${queryString}`;

  // `signal` lets the caller abandon a superseded request instead of
  // queueing another on top of it — five stacked date-filter fetches is
  // what turned an 8s load into a >60s frozen tab (BUG-005).
  const res = await fetch(url, signal ? { signal } : undefined);
  if (!res.ok) throw new Error(`Failed to fetch activities: ${res.statusText}`);
  const data = await res.json();

  return {
    // All consumers share Activity's copy/provider-aware status presentation.
    items: (data.items || []).map((item: ActivityItem) => {
      const progress = copyWorkProgress(item);
      return { ...item, status: progress.status,
        ...(progress.message ? { details: progress.message } : {}) };
    }),
    total: data.total || 0,
    page: data.page || 1,
    size: data.size || 50,
    has_more: data.has_more || false,
    total_capped: data.total_capped === true,
    backup_rollup_timed_out: data.backup_rollup_timed_out === true,
  };
}

export async function cancelJob(jobId: string): Promise<'pending' | 'cancelled'> {
  // Cancel through the toast store when this tab also owns a pending
  // browser download. It stops the header probe or chat subscription.
  const tracked = exportJobs.getSnapshot().find(j => j.id === jobId);
  if (tracked?.status === 'running') {
    if (!await exportJobs.cancel(jobId)) throw new Error('Cancellation not confirmed');
    return exportJobs.getSnapshot().some(j => j.id === jobId) ? 'pending' : 'cancelled';
  }
  const res = await fetch(API.JOBS.CANCEL(jobId), { method: 'POST' });
  if (!res.ok && res.status !== 204) {
    throw new Error(`Failed to cancel job: ${res.statusText}`);
  }
  return res.status === 202 ? 'pending' : 'cancelled';
}

export interface RetryOutcome {
  /** Resource ids we dispatched successfully. */
  dispatched: string[];
  /** Resource ids whose dispatch call failed. */
  failed: string[];
  /** Incomplete resources left over after the per-click cap. */
  remaining: number;
}

/**
 * Re-run only the resources in a batch that did not complete.
 *
 * Fetches the batch's children, selects the PARTIAL/FAILED ones (see
 * `collectIncompleteResourceIds` — IN_PROGRESS is deliberately excluded)
 * and dispatches each one individually.
 *
 * Dispatches sequentially rather than with Promise.all: a wide batch
 * could otherwise fire dozens of simultaneous triggers at the scheduler,
 * and pool pressure is the root of the failures this button exists to
 * recover from. Slower by a few hundred ms, and much better behaved.
 *
 * Never throws for a partial result — per-resource failures come back in
 * `failed` so the UI can report "re-ran 3 of 4" honestly.
 */
export async function retryIncompleteResources(
  batchId: string,
): Promise<RetryOutcome> {
  const children = await fetchBatchChildren(batchId);
  const allTargets = collectIncompleteResourceIds(children.resources);

  // Cap how many go out per click. Sequential dispatch paces the trigger
  // calls but NOT the resulting walks — the scheduler runs everything it
  // has been handed concurrently, which is how six at once saturated the
  // DB pool and blanked this very page. See RETRY_DISPATCH_LIMIT.
  const targets = allTargets.slice(0, RETRY_DISPATCH_LIMIT);
  const remaining = allTargets.length - targets.length;

  const dispatched: string[] = [];
  const failed: string[] = [];

  for (const resourceId of targets) {
    try {
      const res = await fetch(API.JOBS.TRIGGER_USER(resourceId), { method: 'POST' });
      if (res.ok) dispatched.push(resourceId);
      else failed.push(resourceId);
    } catch {
      failed.push(resourceId);
    }
  }

  return { dispatched, failed, remaining };
}

export async function fetchBatchChildren(batchId: string): Promise<BatchChildren> {
  const url = `${API.ACTIVITY.LIST}/batches/${encodeURIComponent(batchId)}/children`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch batch children: ${res.status} ${res.statusText}`);
  }
  const data = await res.json();
  return {
    batchId: data.batchId || batchId,
    resources: data.resources || [],
  };
}

export async function downloadActivityCSV(params?: ActivityListParams): Promise<Blob> {
  let url = `${API.ACTIVITY.LIST}/export`;
  const queryParams = new URLSearchParams();

  if (params?.tenantId) queryParams.append('tenantId', params.tenantId);
  if (params?.serviceType) queryParams.append('serviceType', params.serviceType);
  if (params?.startDate) queryParams.append('start_date', params.startDate);
  if (params?.endDate) queryParams.append('end_date', params.endDate);
  if (params?.operation) queryParams.append('operation', params.operation);
  if (params?.status) queryParams.append('status', params.status);

  const queryString = queryParams.toString();
  if (queryString) url += `?${queryString}`;

  const res = await fetch(url);
  if (res.status === 422) throw new Error('Activity CSV exceeds the scan limit. Narrow the date range and retry.');
  if (res.status === 503) throw new Error('Activity CSV is temporarily unavailable. Please retry.');
  if (!res.ok) throw new Error(`Failed to download activities: ${res.statusText}`);
  return res.blob();
}
