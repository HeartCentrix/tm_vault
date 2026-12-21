import { expectTypeOf, it } from 'vitest';
import type { ContentPage, ResourcePage, SnapshotItemDetail } from './apiModels';
import type { RecoveryItem, RecoveryItemListResponse } from './recovery';
import type { RestoreJobHistory, RestoreHistoryEntry } from './restore';
import type { ResourceListResponse, ResourceItem } from './resource';
import type { ResourceWithBackupsListResponse, SnapshotItemListResponse } from './snapshot';

it('keeps shared item fields and workload-specific recovery fields', () => {
  expectTypeOf<RecoveryItem>().toExtend<SnapshotItemDetail>();
  expectTypeOf<RecoveryItemListResponse['content'][number]['subject']>().toEqualTypeOf<string | undefined>();
  expectTypeOf<SnapshotItemListResponse>().toEqualTypeOf<ContentPage<SnapshotItemDetail>>();
  expectTypeOf<RestoreJobHistory>().toEqualTypeOf<ContentPage<RestoreHistoryEntry>>();
});

it('keeps token pagination distinct from snapshot totals', () => {
  expectTypeOf<ResourceListResponse>().toEqualTypeOf<ResourcePage<ResourceItem>>();
  expectTypeOf<ResourceWithBackupsListResponse>().not.toExtend<ContentPage<unknown>>();
  expectTypeOf<ResourceWithBackupsListResponse['next_page_token']>().toEqualTypeOf<string | null>();
});
