import { afterEach, describe, expect, it, vi } from 'vitest';
import { activityNotice, downloadActivityCSV, getActivities, type ActivityItem } from './activity';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ActivityRow } from '../components/ActivityRow';

afterEach(() => vi.unstubAllGlobals());

const row: ActivityItem = {
  id: 'batch-ten-users', batchId: 'batch-ten-users', operation: 'BACKUP',
  object: '10 users', status: 'In Progress',
  start_time: '2026-11-06T05:06:45', finish_time: '2026-11-06T06:03:10',
  data_backed_up: 4096,
  counts: { total: 50, done: 48, partial: 1, failed: 1, in_progress: 0, queued: 0 },
  warnings: { partial: 1, failed: 1 },
};

async function load(item: ActivityItem) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({
    items: [item], total: 42, page: 2, size: 10, has_more: true,
  }) }));
  return getActivities({ page: 2, size: 10 });
}

describe('shared activity status for Overview and Activity', () => {
  it('reports captured-but-incomplete work as Partial on both pages', async () => {
    const input = { ...row, provider_work: { state: 'INCOMPLETE', failed_units: 1 } };
    const result = await load(input);
    expect(result.items[0]).toEqual({ ...input, status: 'Partial',
      details: 'Some backup content could not be captured' });
    expect(input.status).toBe('In Progress');
    expect(result).toMatchObject({ total: 42, page: 2, size: 10, has_more: true });
  });

  it('reports incomplete work without captured content as Failed', async () => {
    const result = await load({ ...row, data_backed_up: 0, counts: undefined,
      provider_work: { state: 'INCOMPLETE' } });
    expect(result.items[0].status).toBe('Failed');
  });

  it('preserves the failure explanation when Activity renders the normalized row again', async () => {
    const result = await load({ ...row, status: 'Done', details: 'Completed',
      data_backed_up: 0, counts: undefined, provider_work: { state: 'INCOMPLETE' } });
    const html = renderToStaticMarkup(createElement('table', null,
      createElement('tbody', null, createElement(ActivityRow, {
        item: result.items[0], displayedProgressPct: 100,
        formatDate: value => value, renderStatusIcon: status => createElement('span', null, status),
      }))));
    expect(html).toContain('Some backup content could not be captured');
    expect(html).not.toContain('Completed');
  });

  it.each(['WAITING', 'RUNNING', 'SETTLING'])('keeps %s work running despite a terminal raw status', async state => {
    const result = await load({ ...row, status: 'Done', provider_work: { state } });
    expect(result.items[0].status).toBe('In Progress');
  });

  it('keeps active copy work running while provider work reports incomplete', async () => {
    const result = await load({ ...row, status: 'Done', copy_work: { state: 'RUNNING' },
      provider_work: { state: 'INCOMPLETE' } });
    expect(result.items[0].status).toBe('In Progress');
  });

  it('reports failed copy work with saved records as Partial', async () => {
    const result = await load({ ...row, status: 'Done',
      copy_work: { state: 'FAILED', committed_rows: 12 } });
    expect(result.items[0].status).toBe('Partial');
  });

  it.each(['Canceled', 'Expired', 'Failed'] as const)('preserves %s', async status => {
    const result = await load({ ...row, status, provider_work: { state: 'RUNNING' },
      copy_work: { state: 'RUNNING' } });
    expect(result.items[0].status).toBe(status);
  });

  it.each([{ partial: 1 }, { failed: 2 }])('shows a settled backup with %o as Partial', async warnings => {
    const result = await load({ ...row, status: 'Done', counts: undefined, warnings });
    expect(result.items[0].status).toBe('Partial');
  });

  it.each([
    ['In Progress', 'In Progress'], ['Done', 'Partial'], ['Warning', 'Warning'], ['Partial', 'Partial'],
  ] as const)('reads %s with a warning count and no work summaries as %s', async (status, shown) => {
    expect((await load({ ...row, status })).items[0].status).toBe(shown);
  });

  it('the Partial filter asks the server for Partial, and the Done rows it answers with read Partial', async () => {
    const reply = vi.fn().mockResolvedValue(Response.json({ items: [{ ...row, status: 'Done' }], total: 1 }));
    vi.stubGlobal('fetch', reply);
    const result = await getActivities({ status: 'Partial' });
    expect(new URL(reply.mock.calls[0][0], 'http://x').searchParams.get('status')).toBe('Partial');
    expect(result.items.map(i => i.status)).toEqual(['Partial']);
  });

  it('keeps license-only skips informational', async () => {
    const result = await load({ ...row, status: 'Done', counts: undefined, warnings: { skipped_no_license: 2 } });
    expect(result.items[0].status).toBe('Done');
  });

  it.each(['In Progress', 'Done', 'Warning', 'Partial'] as const)('preserves legacy %s without work summaries', async status => {
    const result = await load({ ...row, status, counts: undefined, warnings: null });
    expect(result.items[0].status).toBe(status);
  });
});

describe('Activity cancellation', () => {
  it('keeps HTTP 202 pending and rejects a conflict', async () => {
    const { cancelJob } = await import('./activity');
    const post = vi.fn().mockResolvedValueOnce(new Response(null, { status: 202 }))
      .mockResolvedValueOnce(new Response(null, { status: 409 }));
    vi.stubGlobal('fetch', post);
    await expect(cancelJob('queued')).resolves.toBe('pending');
    await expect(cancelJob('finished')).rejects.toThrow();
  });

  it('stops a locally tracked export without sending a second POST', async () => {
    const { cancelJob } = await import('./activity');
    const { exportJobs } = await import('./exportJobs');
    const stop = vi.fn();
    const post = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', post);
    exportJobs.track('local', 'Chat', { cancelUrl: '/chat/cancel', stop });
    await expect(cancelJob('local')).resolves.toBe('cancelled');
    expect(stop).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledOnce();
    expect(exportJobs.canDownload('local')).toBe(false);
  });
});

it('reports incomplete Activity history even when the visible rows fit one page', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
    items: [], total: 0, has_more: false, total_capped: true, backup_rollup_timed_out: true,
  })));
  const notice = activityNotice(await getActivities());
  expect(notice).toContain('Backup rows timed out');
  expect(notice).toContain('Narrow the date range');
  expect(activityNotice({})).toBe('');
});

it('explains how to retry an oversized Activity CSV', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 422 })));
  await expect(downloadActivityCSV()).rejects.toThrow('Narrow the date range');
});

it.each(['provider', 'copy'])('keeps the partial cause through service and table rendering for %s failures', async source => {
  const result = await load({ ...row, status: 'Partial', details: 'Calendar capture incomplete',
    ...(source === 'provider' ? { provider_work: { state: 'INCOMPLETE' } } : { copy_work: { state: 'FAILED' } }) });
  const html = renderToStaticMarkup(createElement('table', null,
    createElement('tbody', null, createElement(ActivityRow, {
      item: result.items[0], displayedProgressPct: 100,
      formatDate: value => value, renderStatusIcon: status => createElement('span', null, status),
    }))));
  expect(html.match(/Calendar capture incomplete/g)).toHaveLength(1);
  expect(html.match(source === 'provider' ? /Some backup content could not be captured/g : /Backup records are incomplete/g))
    .toHaveLength(1);
});
