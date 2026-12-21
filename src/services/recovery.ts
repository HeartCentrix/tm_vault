import { apiError } from './apiError';
import type { GraphRecord, SnapshotMetadata, GraphAttachment, Mention, Attendee, Recurrence } from './snapshotTypes';
/**
 * Recovery Service - Browse and recover items from backups
 */
import { API } from '../config/api';
import { exportFailure } from './exportFailure';
import { chatScopeError } from './chatErrors';

export interface RecoveryItem extends Pick<GraphRecord, 'createdBy' | 'lastModifiedBy' | 'lastModifiedDateTime' | 'createdDateTime' | 'size'> {
  id: string;
  snapshotId: string;
  externalId: string;
  itemType: string;
  name: string;
  // Generic
  subject?: string;
  organizerEmail?: string;
  recurrenceType?: string;
  contentChecksum?: string;
  htmlContent?: string;
  content?: string;
  from?: string;
  to?: string;
  cc?: string;
  date?: string;
  preview?: string;
  body?: string;
  bodyContentType?: string;
  folderPath?: string;
  contentSize: number;
  blobPath?: string;
  metadata: SnapshotMetadata;
  isDeleted: boolean;
  createdAt: string;
  hasAttachments?: boolean;
  attachments?: GraphAttachment[];
  // Email
  bodyPreview?: string;
  // Chat
  sender?: string;
  senderEmail?: string;
  chatTopic?: string;
  chatId?: string;
  channelName?: string;
  mentions?: Mention[];
  isReply?: boolean;
  // Calendar
  start?: string;
  end?: string;
  timeZone?: string;
  isAllDay?: boolean;
  location?: string;
  organizer?: string;
  attendees?: Attendee[];
  isOnlineMeeting?: boolean;
  recurrence?: Recurrence;
  showAs?: string;
}

export interface RecoveryItemListResponse {
  content: RecoveryItem[];
  totalPages: number;
  totalElements: number;
  size: number;
  number: number;
}

export interface RecoveryRequest {
  restoreType: 'IN_PLACE' | 'CROSS_USER' | 'CROSS_RESOURCE' | 'EXPORT_ZIP' | 'EXPORT_PST' | 'DOWNLOAD';
  snapshotIds: string[];
  itemIds: string[];
  // Files folder-select v2 — folders ticked by the user; server expands
  // via shared.folder_resolver on the `folder_path` index.
  folderPaths?: string[];
  // Files folder-select v2 — files un-ticked inside a ticked folder;
  // server subtracts them from the resolver output.
  excludedItemIds?: string[];
  // IN_PLACE restore: OVERWRITE replaces in place, SEPARATE_FOLDER
  // lands under `Restored by TM/{date}/…`. Required when
  // restoreType === 'IN_PLACE' via the /export-or-restore endpoint.
  conflictMode?: 'OVERWRITE' | 'SEPARATE_FOLDER';
  // CROSS_RESOURCE restore: target resource must be in the same
  // workload family (ONEDRIVE / SHAREPOINT_SITE / TEAMS_CHANNEL /
  // M365_GROUP / USER_ONEDRIVE) and same tenant.
  targetResourceId?: string;
  targetUserId?: string;
  exportFormat?: string;
  workloads?: string[];
  includeAttachments?: boolean;
  // True when selection came from a folder checkbox (preserve folder
  // tree in the output ZIP even if expansion is a single file).
  preserveTree?: boolean;
  // Optional folder filter for USER_CONTACT exports. Omit (or empty) to
  // include all contact folders. Backend filters items by parentFolderName.
  contactFolders?: string[];
  // Entra-specific export fields (entra_directory resourceKind only)
  entraSections?: string[];
  format?: string;
  includeNestedDetail?: boolean;
  // PST-specific fields (restoreType === 'EXPORT_PST' only)
  pstGranularity?: 'MAILBOX' | 'FOLDER' | 'ITEM';
  pstIncludeTypes?: string[];
}

export interface RecoveryResponse {
  jobId: string;
  status: string;
  restoreType: string;
  snapshotCount: number;
  itemCount: number;
}

// Auth rides on the HttpOnly cookie now — fetch picks it up automatically
// thanks to the credentials: 'include' default in main.tsx. The shim below
// is left as a no-op so we don't have to touch every call site.
const getAuthHeaders = (): Record<string, string> => ({});

export const RecoveryService = {
  /**
   * List items in a snapshot for a given content type and folder
   */
  async listItems(
    snapshotId: string,
    folderPath: string,
    contentType: string,
    page = 1,
    size = 50,
    searchQuery?: string
  ): Promise<RecoveryItemListResponse> {
    let url = `${API.SNAPSHOTS.ITEMS(snapshotId)}?page=${page}&size=${size}`;
    if (contentType) url += `&contentType=${contentType}`;
    if (folderPath && folderPath !== 'all') url += `&folderPath=${encodeURIComponent(folderPath)}`;
    if (searchQuery) url += `&query=${encodeURIComponent(searchQuery)}`;

    const res = await fetch(url, { headers: getAuthHeaders() });
    if (!res.ok) throw await apiError(res, 'Failed to fetch items');
    return res.json();
  },

  /**
   * Get item detail/preview
   */
  async getItemDetail(snapshotId: string, itemId: string): Promise<RecoveryItem> {
    const url = API.SNAPSHOTS.ITEM_DETAIL(snapshotId, itemId);
    const res = await fetch(url, { headers: getAuthHeaders() });
    if (!res.ok) throw await apiError(res, 'Failed to fetch item detail');
    return res.json();
  },

  /**
   * Trigger recovery/restore for selected items
   */
  async triggerRecovery(request: RecoveryRequest): Promise<RecoveryResponse> {
    const url = API.RESTORE.TRIGGER;
    const res = await fetch(url, {
      method: 'POST',
      headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    });
    if (!res.ok) throw await apiError(res, 'Failed to trigger recovery');
    return res.json();
  },

  /**
   * Trigger export/download for selected items
   */
  async triggerExport(request: RecoveryRequest): Promise<RecoveryResponse> {
    const url = API.EXPORT.TRIGGER;
    const res = await fetch(url, {
      method: 'POST',
      headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    });
    if (!res.ok) throw await apiError(res, 'Failed to trigger export');
    return res.json();
  },

  /**
   * Files folder-select v2 unified entry point — download or restore for
   * OneDrive / SharePoint / Teams Files / Groups Files. Accepts
   * `folderPaths` so the server resolves descendants via the
   * `folder_path` index instead of the UI materialising item ids.
   * Body is validated server-side (see files_export_or_restore in
   * services/job-service/main.py).
   */
  async exportOrRestore(
    resourceId: string,
    request: RecoveryRequest,
  ): Promise<{ jobId: string; status: string }> {
    const res = await fetch(API.RESOURCES.EXPORT_OR_RESTORE(resourceId), {
      method: 'POST',
      headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    });
    if (!res.ok) {
      const err = new Error(`Export/Restore failed: ${res.status}`) as Error & {
        status?: number;
        body?: unknown;
      };
      err.status = res.status;
      try { err.body = await res.json(); } catch { /* no body */ }
      throw err;
    }
    return res.json();
  },

  /**
   * Search across all snapshots for a resource
   */
  async search(
    resourceId: string,
    query: string,
    contentType?: string,
    page = 1,
    size = 50
  ): Promise<RecoveryItemListResponse> {
    let url = `${API.SEARCH.SEARCH}?query=${encodeURIComponent(query)}&resourceId=${resourceId}&page=${page}&size=${size}`;
    if (contentType) url += `&contentType=${contentType}`;

    const res = await fetch(url, { headers: getAuthHeaders() });
    if (!res.ok) throw await apiError(res, 'Failed to search');
    return res.json();
  },

  async triggerChatExport(req: {
    resourceId: string;
    snapshotIds: string[];
    threadPath?: string;
    chatId?: string;
    itemIds: string[];
    exportFormat: 'HTML' | 'JSON' | 'PDF';
    includeAttachments: boolean;
    force?: boolean;
    idempotencyKey?: string;
  }) {
    const headers: Record<string, string> = {
      ...getAuthHeaders(),
      'Content-Type': 'application/json',
    };
    if (req.idempotencyKey) headers['Idempotency-Key'] = req.idempotencyKey;
    const res = await fetch(API.EXPORT.CHAT.TRIGGER, {
      method: 'POST',
      headers,
      body: JSON.stringify(req),
    });
    if (res.status === 409) throw { status: 409, body: await res.json() };
    if (res.status === 429) throw { status: 429, body: await res.json() };
    if (!res.ok) throw await chatScopeError(res, 'Could not start chat export');
    return (await res.json()) as {
      jobId: string;
      estimatedMessages: number;
      estimatedBytes: number;
      softCapWarning: boolean;
    };
  },

  async estimateChatExport(req: {
    resourceId: string;
    snapshotIds: string[];
    threadPath?: string;
    chatId?: string;
    itemIds: string[];
    exportFormat: 'HTML' | 'JSON' | 'PDF';
    includeAttachments: boolean;
  }) {
    const res = await fetch(API.EXPORT.CHAT.ESTIMATE, {
      method: 'POST',
      headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    });
    if (!res.ok) throw await chatScopeError(res, 'Could not estimate chat export');
    return (await res.json()) as {
      messages: number;
      attachmentBytes: number;
      estimatedZipBytes: number;
      layoutMode: 'single_thread' | 'per_message';
      softCapExceeded: boolean;
      hardCapExceeded: boolean;
    };
  },

  subscribeChatExportStatus(jobId: string, cb: {
    onProgress: (p: unknown) => void;
    onCancelled?: () => void;
    onComplete: (c: { url: string; sizeBytes: number; sha256: string; unavailableAttachmentCount?: number }) => void;
    onError:    (e: { code: string }) => void;
  }): () => void {
    const url = API.EXPORT.CHAT.STATUS(jobId);
    // The HttpOnly access_token cookie travels because withCredentials=true.
    // Don't pass the token in the URL — that leaks it into server logs and
    // browser history, and it isn't readable from JS in any case now.
    const es = new EventSource(url, { withCredentials: true });
    let fallback: number | undefined;
    const request = new AbortController();
    const { signal } = request;
    const stop = () => {
      request.abort();
      es.close();
      if (fallback !== undefined) window.clearTimeout(fallback);
    };
    const fail = (code: string) => {
      stop();
      cb.onError({ code: code === 'EXPORT_EXPIRED' ? 'Export expired. Create a new export.' : code });
    };
    const cancelled = () => {
      if (signal.aborted) return;
      stop();
      cb.onCancelled?.();
    };
    const complete = (file: Parameters<typeof cb.onComplete>[0]) => {
      if (signal.aborted) return;
      if (!file?.url) return fail('Export produced no file. Check Activity.');
      stop();
      cb.onComplete(file);
    };
    const poll = async () => {
      if (signal.aborted) return;
      try {
        const response = await fetch(url, { headers: getAuthHeaders(), signal });
        if (signal.aborted) return;
        if ([401, 403, 404].includes(response.status)) return fail('Chat export is unavailable. Check Activity.');
        if (response.ok) {
          const body = await response.json();
          if (signal.aborted) return;
          if (body.exportExpired) return fail('EXPORT_EXPIRED');
          if (body.status === 'COMPLETED') return complete(body.download);
          if (body.status === 'CANCELLED') return cancelled();
          if (body.status === 'FAILED') return fail(exportFailure(body.error, jobId));
          cb.onProgress(body);
        }
      } catch { /* Retry transient transport failures while subscribed. */ }
      if (!signal.aborted) fallback = window.setTimeout(poll, 2000);
    };

    es.addEventListener('cancelled', cancelled);
    es.addEventListener('progress', (e: MessageEvent) => {
      if (signal.aborted) return;
      try { cb.onProgress(JSON.parse(e.data)); } catch { /* ignore */ }
    });
    es.addEventListener('complete', (e: MessageEvent) => {
      if (signal.aborted) return;
      let file;
      try { file = JSON.parse(e.data); }
      catch { return fail('Invalid chat export response. Check Activity.'); }
      complete(file);
    });
    es.addEventListener('error', (event) => {
      if (signal.aborted || fallback !== undefined) return;
      // A named SSE error carries the worker failure. A network error has
      // no payload and should switch to sequential JSON polling.
      if ('data' in event && typeof event.data === 'string') {
        let failure: unknown;
        try { failure = JSON.parse(event.data); } catch { /* generic failure */ }
        return fail(exportFailure(failure, jobId));
      }
      es.close();
      fallback = window.setTimeout(poll, 2000);
    });
    return stop;
  },
};
