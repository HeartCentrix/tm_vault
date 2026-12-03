import { afterEach, expect, it, vi } from 'vitest';
import { SnapshotService } from './snapshot';

afterEach(() => vi.unstubAllGlobals());

it('sends search and deep-link params to the server, encoded', async () => {
  const fetcher = vi.fn().mockImplementation(async () => new Response(JSON.stringify({
    item_number: 0, page_number: 2, next_page_token: null, items: [],
  })));
  vi.stubGlobal('fetch', fetcher);
  await SnapshotService.listResourcesWithBackups('t-1', 2, 100, { q: 'o\'brien & co', resourceId: 'r/1?x' });
  const url = new URL(fetcher.mock.calls[0][0], 'https://vault.invalid');
  expect(url.searchParams.get('tenantId')).toBe('t-1');
  expect(url.searchParams.get('page')).toBe('2');
  expect(url.searchParams.get('size')).toBe('100');
  expect(url.searchParams.get('q')).toBe('o\'brien & co');
  expect(url.searchParams.get('resourceId')).toBe('r/1?x');

  await SnapshotService.listResourcesWithBackups('t-1');
  const plain = new URL(fetcher.mock.calls[1][0], 'https://vault.invalid');
  expect(plain.searchParams.has('q')).toBe(false);
  expect(plain.searchParams.has('resourceId')).toBe(false);
});
