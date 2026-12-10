import { describe, expect, it } from 'vitest';
import { walkAllPages } from './folderWalk';

// A SharePoint / Groups / Entra view loaded one 5,000-row page, so files past it were missing from the
// list and from select-all (and so from restore / download). The view now reads every page.
function pages(total: number) {
  const requested: Array<[number, number]> = [];
  const fetchPage = async (page: number, size: number) => {
    requested.push([page, size]);
    const start = (page - 1) * size;
    const ids = Array.from({ length: Math.max(0, Math.min(size, total - start)) }, (_, i) => `id-${start + i}`);
    return { content: ids.map(id => ({ id })), totalPages: Math.max(1, Math.ceil(total / size)) };
  };
  return { fetchPage, requested };
}

describe('walkAllPages', () => {
  it('reads every page of the listing', async () => {
    const { fetchPage, requested } = pages(12001);
    const rows = await walkAllPages(fetchPage, 5000);
    expect(new Set(rows.map(r => r.id)).size).toBe(12001);
    expect(requested).toEqual([[1, 5000], [2, 5000], [3, 5000]]);
  });
  it('stops after one request when everything fits one page, including empty lists', async () => {
    for (const total of [0, 7, 5000]) {
      const { fetchPage, requested } = pages(total);
      expect(await walkAllPages(fetchPage, 5000)).toHaveLength(total);
      expect(requested).toHaveLength(1);
    }
  });
});
