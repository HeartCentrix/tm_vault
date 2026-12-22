import type { ContentPage } from './apiModels';
import { apiError } from './apiError';
/**
 * Restore Service - Trigger and manage restore operations
 */
import { API } from '../config/api';

export type RestoreType =
  | 'IN_PLACE'
  | 'CROSS_USER'
  | 'CROSS_RESOURCE'
  | 'EXPORT_PST'
  | 'EXPORT_ZIP'
  | 'DOWNLOAD';

export interface RestoreRequest {
  restoreType: RestoreType;
  snapshotIds?: string[];
  /** Whether itemIds is a real user selection or a deliberate
   *  whole-resource operation. An empty selection and a whole-snapshot
   *  restore are otherwise indistinguishable on the wire — both send
   *  itemIds: [] — so job-service cannot refuse the dangerous one without
   *  this. Callers that already mark themselves whole-resource some other
   *  way (entraSections, recoverMode=directory, workloads, newSiteName,
   *  azureRestoreMode) are exempt server-side and need not send it. */
  selectionScope?: 'SELECTED' | 'ALL';
  itemIds?: string[];
  // Folder-checkbox scope (e.g. `/Inbox`, `Contacts`). Backend's
  // shared.folder_resolver expands these into item ids against the
  // folder_path index, so the UI doesn't have to materialise the full
  // list. Union with itemIds.
  folderPaths?: string[];
  // Items un-ticked inside a ticked folder — the resolver subtracts
  // these from the folderPaths expansion (see shared.folder_resolver).
  excludedItemIds?: string[];
  targetUserId?: string;
  targetResourceId?: string;
  /** For Power Platform restores: target environment to restore the app/flow into.
   *  When omitted, the restore-worker falls back to the source environment from the snapshot. */
  targetEnvironmentId?: string;
  exportFormat?: string;
  targetFolder?: string;
  overwrite?: boolean;
  workloads?: string[];
  entraSections?: string[];
  format?: 'csv' | 'json';
  includeNestedDetail?: boolean;
  recoverMode?: 'selected' | 'directory';
  includeGroupMembership?: boolean;
  includeAuMembership?: boolean;
}

export interface RestoreResponse {
  jobId: string;
  status: string;
  restoreType: string;
  snapshotCount: number;
  itemCount: number;
}

export interface RestoreJobStatus {
  jobId: string;
  status: string;
  progress: number;
  exportExpired?: boolean;
  exportExpiresAt?: string;
  outcome: {
    restoredCount?: number;
    failedCount?: number;
    skippedCount?: number;
    exportedCount?: number;
    manualActions?: string[];
    summary: string | null;
    diagnostic?: { code: string; message: string; nextStep: string };
  } | null;
}

export interface RestoreHistoryEntry {
  id: string;
  status: string;
  createdAt: string;
  restoreType?: string;
}

export type RestoreJobHistory = ContentPage<RestoreHistoryEntry> & { tenantId?: string | null };

const JSON_HEADERS: Record<string, string> = { 'Content-Type': 'application/json' };

export const RestoreService = {
  async triggerRestore(request: RestoreRequest): Promise<RestoreResponse> {
    const res = await fetch(API.RESTORE.TRIGGER, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(request),
    });
    if (!res.ok) throw await apiError(res, 'Failed to trigger restore');
    return res.json();
  },

  async triggerMailboxRestore(request: RestoreRequest): Promise<RestoreResponse> {
    const res = await fetch(API.RESTORE.MAILBOX, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(request),
    });
    if (!res.ok) throw await apiError(res, 'Failed to trigger mailbox restore');
    return res.json();
  },

  async triggerOnedriveRestore(request: RestoreRequest): Promise<RestoreResponse> {
    const res = await fetch(API.RESTORE.ONEDRIVE, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(request),
    });
    if (!res.ok) throw await apiError(res, 'Failed to trigger OneDrive restore');
    return res.json();
  },

  async triggerSharepointRestore(request: RestoreRequest): Promise<RestoreResponse> {
    const res = await fetch(API.RESTORE.SHAREPOINT, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(request),
    });
    if (!res.ok) throw await apiError(res, 'Failed to trigger SharePoint restore');
    return res.json();
  },

  async triggerEntraRestore(request: RestoreRequest): Promise<RestoreResponse> {
    const res = await fetch(API.RESTORE.ENTRA_OBJECT, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(request),
    });
    if (!res.ok) throw await apiError(res, 'Failed to trigger Entra restore');
    return res.json();
  },

  async getRestoreStatus(jobId: string): Promise<RestoreJobStatus> {
    const res = await fetch(API.RESTORE.STATUS(jobId));
    if (!res.ok) throw await apiError(res, 'Failed to fetch restore status');
    return res.json();
  },

  async getRestoreHistory(page = 1, size = 20, tenantId?: string, signal?: AbortSignal): Promise<RestoreJobHistory> {
    const query = new URLSearchParams({ page: String(page), size: String(size) });
    if (tenantId) query.set('tenantId', tenantId);
    const url = `${API.RESTORE.HISTORY}?${query}`;
    const res = await fetch(url, { signal });
    if (!res.ok) throw await apiError(res, 'Failed to fetch restore history');
    const data: RestoreJobHistory = await res.json();
    // Older job services ignore tenantId and return global rows.
    if (tenantId && data.tenantId !== tenantId.toLowerCase()) {
      throw new Error('Tenant-scoped restore history is unavailable.');
    }
    return data;
  },

  async triggerExport(request: RestoreRequest): Promise<RestoreResponse> {
    // Exports use the same restore endpoint with EXPORT_ZIP or EXPORT_PST type
    return this.triggerRestore(request);
  },

  async getExportDownloadUrl(jobId: string): Promise<string> {
    return API.EXPORT.DOWNLOAD(jobId);
  },
};
