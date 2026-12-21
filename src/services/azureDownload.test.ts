import { afterEach, expect, it, vi } from 'vitest';
import { auditVmDownload } from './azureDownload';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it.each(['SUCCESS', 'PARTIAL', 'FAILURE', 'CANCELLED'])('correlates browser JSON trigger and %s', async outcome => {
  const reports: { downloadId: string; outcome: string }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toMatch(/snapshot-items\/disk\/download-audit$/);
    reports.push(JSON.parse(String(init.body)));
    return new Response('{}');
  }));
  const error = new Error('private data');
  if (outcome === 'CANCELLED') error.name = 'AbortError';
  const attempt = auditVmDownload('disk', async () => {
    expect(reports.map(r => r.outcome)).toEqual(['IN_PROGRESS']);
    if (outcome === 'PARTIAL') return 'PARTIAL';
    if (outcome !== 'SUCCESS') throw error;
  });
  if (outcome === 'SUCCESS' || outcome === 'PARTIAL') await attempt;
  else await expect(attempt).rejects.toBe(error);
  expect(reports).toEqual([
    { downloadId: expect.any(String), outcome: 'IN_PROGRESS' },
    { downloadId: reports[0].downloadId, outcome },
  ]);
});

it('still hands off JSON if the audit service is unreachable', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
  const save = vi.fn().mockResolvedValue(undefined);
  await auditVmDownload('vm', save);
  expect(save).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledTimes(2);
});
