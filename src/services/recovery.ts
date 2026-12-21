/**
 * Recovery Service - Browse and recover items from backups
 */
import { API } from '../config/api';
import { chatScopeError } from './chatErrors';

export interface RecoveryItem {
  id: string;
  snapshotId: string;
  externalId: string;
  itemType: string;
  name: string;
  // Generic
  subject?: string;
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
  metadata: Record<string, any>;
  isDeleted: boolean;
  createdAt: string;
  hasAttachments?: boolean;
  attachments?: any[];
  // Email
  bodyPreview?: string;
  // Chat
  sender?: string;
  senderEmail?: string;
  chatTopic?: string;
  chatId?: string;
  channelName?: string;
  mentions?: any[];
  isReply?: boolean;
  // Calendar
  start?: string;
  end?: string;
  timeZone?: string;
  isAllDay?: boolean;
  location?: string;
  organizer?: string;
  attendees?: any[];
  isOnlineMeeting?: boolean;
  recurrence?: any;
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
    if (!res.ok) throw new Error('Failed to fetch items');
    return res.json();
  },

  /**
   * Get item detail/preview
   */
  async getItemDetail(snapshotId: string, itemId: string): Promise<RecoveryItem> {
    const url = API.SNAPSHOTS.ITEM_DETAIL(snapshotId, itemId);
    const res = await fetch(url, { headers: getAuthHeaders() });
    if (!res.ok) throw new Error('Failed to fetch item detail');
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
    if (!res.ok) throw new Error('Failed to trigger recovery');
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
    if (!res.ok) throw new Error('Failed to trigger export');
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
    if (!res.ok) throw new Error('Failed to search');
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
    onProgress: (p: any) => void;
    onCancelled?: () => void;
    onComplete: (c: { url: string; sizeBytes: number; sha256: string; unavailableAttachmentCount?: number }) => void;
    onError:    (e: any) => void;
  }): () => void {
    const url = API.EXPORT.CHAT.STATUS(jobId);
    // The HttpOnly access_token cookie travels because withCredentials=true.
    // Don't pass the token in the URL — that leaks it into server logs and
    // browser history, and it isn't readable from JS in any case now.
    const es = new EventSource(url, { withCredentials: true });
    let fallback: number | null = null;

    es.addEventListener('cancelled', () => {
      es.close();
      cb.onCancelled?.();
    });
    es.addEventListener('progress', (e: MessageEvent) => {
      try { cb.onProgress(JSON.parse(e.data)); } catch { /* ignore */ }
    });
    es.addEventListener('complete', (e: MessageEvent) => {
      try { cb.onComplete(JSON.parse(e.data)); } catch { cb.onComplete({ url: '', sizeBytes: 0, sha256: '' }); }
      es.close();
    });
    es.addEventListener('error', async () => {
      es.close();
      fallback = window.setInterval(async () => {
        const r = await fetch(url, { headers: getAuthHeaders() });
        if (!r.ok) return;
        const body = await r.json();
        if (body.status === 'COMPLETED') {
          cb.onComplete(body.download);
          if (fallback) { window.clearInterval(fallback); fallback = null; }
        } else if (body.status === 'FAILED' || body.status === 'CANCELLED') {
          if (body.status === 'CANCELLED' && cb.onCancelled) cb.onCancelled();
          else cb.onError(body.error ?? { code: body.status });
          if (fallback) { window.clearInterval(fallback); fallback = null; }
        } else {
          cb.onProgress(body);
        }
      }, 2000);
    });

    return () => {
      es.close();
      if (fallback) { window.clearInterval(fallback); fallback = null; }
    };
  },
};
