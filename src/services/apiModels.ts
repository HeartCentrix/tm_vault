import type { SnapshotMetadata } from './snapshotTypes';

/** Snapshot, recovery and restore-history responses. */
export interface ContentPage<T> {
  content: T[];
  totalPages: number;
  totalElements: number;
  size: number;
  number: number;
}

/** The count is endpoint-specific. Follow next_page_token when walking pages. */
export interface ResourcePage<T> {
  item_number: number;
  page_number: number;
  next_page_token: string | null;
  items: T[];
}

export interface SnapshotItemDetail {
  id: string;
  snapshotId: string;
  externalId: string;
  itemType: string;
  name: string;
  folderPath?: string;
  chatId?: string;
  contentSize: number;
  metadata: SnapshotMetadata;
  isDeleted: boolean;
  createdAt: string;
  blobPath?: string;
}
