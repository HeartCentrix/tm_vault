import { afterEach, describe, expect, it, vi } from 'vitest';

// A restore/export where some items failed ends PARTIAL server-side (the artifact is still served);
// before this, the poll only knew COMPLETED/FAILED/CANCELLED and the toast said "timed out".
describe('exportJobs poll', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

  it('downloads a PARTIAL export and marks it ready with a partial note', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(url);
      if (url.includes('/download')) return new Response(new Blob(['zip']), { headers: { 'Content-Disposition': 'attachment; filename="x.zip"' } });
      return new Response(JSON.stringify({ id: 'j1', status: 'PARTIAL', outcome: { summary: '1 of 6 items failed' } }));
    }));
    const click = vi.fn();
    vi.stubGlobal('document', { createElement: () => ({ click }), body: { appendChild() {}, removeChild() {} } });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x'); vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const { exportJobs } = await import('./exportJobs');
    exportJobs.start('j1', 'Mail export', 'x.zip', 1);
    await vi.waitFor(() => expect(exportJobs.getSnapshot().find((j) => j.id === 'j1')?.status).toBe('ready'));
    expect(click).toHaveBeenCalled();
    expect(urls.some((u) => u.includes('/download'))).toBe(true);
    expect(exportJobs.getSnapshot().find((j) => j.id === 'j1')?.partial).toBe(true);
    // The server's reason (GET /jobs/{id} outcome.summary) rides along for the toast.
    expect(exportJobs.getSnapshot().find((j) => j.id === 'j1')?.reason).toBe('1 of 6 items failed');
  });
});

// Real tenant: a 1,355-item archive PST took 27 min and the old 600×3 s cap said "timed out" while the
// server job kept running; the finished 509 MB artifact was then buffered whole in the tab via .blob().
describe('exportJobs long jobs', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); });

  function stubServer(statusOf: () => string, download: () => Response = () => new Response('zip', {
    headers: { 'Content-Disposition': 'attachment; filename="pst.zip"' } })) {
    const polls: number[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/download')) return download();
      polls.push(Date.now());
      const s = statusOf();
      return s === '404' ? new Response('{}', { status: 404 }) : new Response(JSON.stringify({ status: s }));
    }));
    const anchors: { href?: string; download?: string; click: () => void }[] = [];
    vi.stubGlobal('document', {
      createElement: () => { const a = { click: vi.fn() }; anchors.push(a); return a; },
      body: { appendChild() {}, removeChild() {} },
    });
    return { polls, anchors };
  }
  const job = async (id: string) => (await import('./exportJobs')).exportJobs.getSnapshot().find((j) => j.id === id);

  it('keeps polling past 30 minutes while the server says RUNNING, backing off to at most 30 s', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
    let status = 'RUNNING';
    const { polls } = stubServer(() => status);
    const { exportJobs } = await import('./exportJobs');
    exportJobs.start('long1', 'PST export', 'x.zip', 3000);
    await vi.advanceTimersByTimeAsync(45 * 60_000);
    expect((await job('long1'))?.status).toBe('running');
    const gaps = polls.slice(1).map((t, i) => t - polls[i]);
    expect(gaps[0]).toBe(3000);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(30_000);
    expect(gaps[gaps.length - 1]).toBeGreaterThan(gaps[0]);
    status = 'COMPLETED';
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await job('long1'))?.status).toBe('ready');
  });

  it('shows a job waiting for a server download slot, then preparing once it has one', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
    let body: Record<string, string> = { status: 'RUNNING', waiting: 'download_slot' };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body))));
    const { exportJobs } = await import('./exportJobs');
    exportJobs.start('slot1', 'Mail export', 'x.zip', 3000);
    await vi.advanceTimersByTimeAsync(3000);
    expect((await job('slot1'))?.waiting).toBe(true);
    body = { status: 'RUNNING' };
    await vi.advanceTimersByTimeAsync(5000);
    expect((await job('slot1'))?.waiting).toBe(false);
  });

  it('hands the finished artifact to the browser to stream to disk instead of buffering it', async () => {
    const { anchors } = stubServer(() => 'COMPLETED');
    const objectUrl = vi.spyOn(URL, 'createObjectURL');
    const { exportJobs } = await import('./exportJobs');
    const { API } = await import('../config/api');
    exportJobs.start('dl1', 'PST export', 'x.zip', 1);
    await vi.waitFor(async () => expect((await job('dl1'))?.status).toBe('ready'));
    expect(anchors).toHaveLength(1);
    expect(anchors[0].href).toBe(API.EXPORT.DOWNLOAD('dl1'));
    expect(anchors[0].download).toBe('pst.zip');
    expect(anchors[0].click).toHaveBeenCalled();
    expect(objectUrl).not.toHaveBeenCalled();
  });

  it('reports an artifact the server will not serve instead of saving its error page', async () => {
    const { anchors } = stubServer(() => 'COMPLETED', () => new Response('{"detail":"no file"}', { status: 422 }));
    const { exportJobs } = await import('./exportJobs');
    exportJobs.start('dl2', 'PST export', 'x.zip', 1);
    await vi.waitFor(async () => expect((await job('dl2'))?.status).toBe('failed'));
    expect(anchors).toHaveLength(0);
  });

  it('stops on a missing job and on FAILED', async () => {
    stubServer(() => '404');
    const { exportJobs } = await import('./exportJobs');
    exportJobs.start('gone1', 'PST export', 'x.zip', 1);
    await vi.waitFor(async () => expect((await job('gone1'))?.status).toBe('failed'));
    expect((await job('gone1'))?.error).toMatch(/no longer exists/);
    vi.unstubAllGlobals();
    stubServer(() => 'FAILED');
    exportJobs.start('bad1', 'PST export', 'x.zip', 1);
    await vi.waitFor(async () => expect((await job('bad1'))?.status).toBe('failed'));
  });
});

describe('export cancellation', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.resetModules(); });

  it.each(['status', 'download'])('ignores a late %s response after cancel', async (step) => {
    vi.useFakeTimers();
    const click = vi.fn();
    vi.stubGlobal('document', { createElement: () => ({ click }), body: { appendChild() {}, removeChild() {} } });
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => { finish = resolve; });
    const requests = vi.fn(async (url: string) => {
      if (url.includes('/cancel')) return new Response(null, { status: 204 });
      const download = url.includes('/download');
      if (download === (step === 'download')) return pending;
      return download ? new Response('zip') : Response.json({ status: 'COMPLETED' });
    });
    vi.stubGlobal('fetch', requests);
    const { exportJobs } = await import('./exportJobs');
    const id = 'late-' + step;
    exportJobs.start(id, 'Export', 'x.zip', 1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(requests).toHaveBeenCalledTimes(step === 'download' ? 2 : 1);
    await exportJobs.cancel(id);
    finish(step === 'download' ? new Response('zip') : Response.json({ status: 'COMPLETED' }));
    await vi.advanceTimersByTimeAsync(10000);
    expect(click).not.toHaveBeenCalled();
    expect(requests).toHaveBeenCalledTimes(step === 'download' ? 3 : 2);
  });

  it('retains failed cancellation for retry and suppresses late chat completion', async () => {
    const stop = vi.fn();
    const requests = vi.fn().mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', requests);
    const { exportJobs } = await import('./exportJobs');
    exportJobs.track('retry', 'Chat', { cancelUrl: '/cancel', stop });
    await exportJobs.cancel('retry');
    exportJobs.markReady('retry');
    expect(exportJobs.getSnapshot().find(j => j.id === 'retry')?.cancelError).toBeTruthy();
    expect(exportJobs.canDownload('retry')).toBe(false);
    await exportJobs.cancel('retry');
    expect(stop).toHaveBeenCalledTimes(1);
    expect(requests).toHaveBeenCalledTimes(2);
    expect(exportJobs.getSnapshot().some(j => j.id === 'retry')).toBe(false);
  });

  it('keeps an accepted request pending until terminal confirmation and sends one POST', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ status: 'CANCELLING' }, { status: 202 }))
      .mockResolvedValueOnce(Response.json({ status: 'CANCELLED' }));
    vi.stubGlobal('fetch', fetcher);
    const { exportJobs } = await import('./exportJobs');
    exportJobs.track('accepted', 'Chat', { cancelUrl: '/cancel' });
    await Promise.all([exportJobs.cancel('accepted'), exportJobs.cancel('accepted')]);
    expect(exportJobs.getSnapshot().find(j => j.id === 'accepted')?.cancelling).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(exportJobs.getSnapshot().some(j => j.id === 'accepted')).toBe(false);
  });

  it('allows dismissal if the job disappears during cancellation', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(null, { status: 202 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 })));
    const { exportJobs } = await import('./exportJobs');
    exportJobs.track('missing', 'Chat', { cancelUrl: '/cancel' });
    await exportJobs.cancel('missing');
    await vi.advanceTimersByTimeAsync(3000);
    expect(exportJobs.getSnapshot().find(j => j.id === 'missing')).toMatchObject({ status: 'failed', cancelling: false });
    await exportJobs.cancel('missing');
    expect(exportJobs.getSnapshot().some(j => j.id === 'missing')).toBe(false);
  });

  it('reports completion winning a cancel race without auto-downloading', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ status: 'COMPLETED' }, { status: 202 })));
    const { exportJobs } = await import('./exportJobs');
    exportJobs.track('finished', 'Chat', { cancelUrl: '/cancel' });
    await exportJobs.cancel('finished');
    const job = exportJobs.getSnapshot().find(j => j.id === 'finished');
    expect(job?.status).toBe('failed');
    expect(job?.error).toContain('Activity');
  });
});

describe('failed downloads', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.resetModules(); });

  it.each([401, 403])('stops polling on HTTP %i', async status => {
    vi.useFakeTimers();
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status }));
    vi.stubGlobal('fetch', fetcher);
    const { exportJobs } = await import('./exportJobs');
    exportJobs.start('denied', 'Zip', 'x.zip', 1000);
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(exportJobs.getSnapshot().find(j => j.id === 'denied')?.status).toBe('failed');
  });

  it.each([200, 403, 422, 503])('rejects non-attachment HTTP %i and retries only recoverable downloads', async status => {
    vi.useFakeTimers();
    const click = vi.fn();
    vi.stubGlobal('document', { createElement: () => ({ click }), body: { appendChild() {}, removeChild() {} } });
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ status: 'PARTIAL', outcome: { summary: 'one missing' } }))
      .mockResolvedValueOnce(new Response('private details', { status }))
      .mockResolvedValueOnce(new Response(null, { headers: { 'Content-Disposition': 'attachment; filename="out.zip"' } }));
    vi.stubGlobal('fetch', fetcher);
    const { exportJobs } = await import('./exportJobs');
    exportJobs.start('failed', 'Export', 'x.zip', 1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(click).not.toHaveBeenCalled();
    const row = () => exportJobs.getSnapshot().find(j => j.id === 'failed');
    expect(row()?.status).toBe('failed');
    expect(row()?.error).not.toContain('private');
    expect(!!row()?.retryable).toBe(status === 503);
    await Promise.all([exportJobs.retryDownload('failed'), exportJobs.retryDownload('failed')]);
    if (status === 503) {
      expect(fetcher.mock.calls[2][0]).toMatch(/download\?probe=true$/);
      expect(click).toHaveBeenCalledTimes(1);
      expect(row()).toMatchObject({ status: 'ready', partial: true, reason: 'one missing' });
    } else expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('does not claim chat success when the browser handoff throws', async () => {
    const removeChild = vi.fn();
    vi.stubGlobal('document', { createElement: () => ({ click() { throw Error('blocked'); } }),
      body: { appendChild() {}, removeChild } });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, {
      headers: { 'Content-Disposition': 'attachment; filename="chat.zip"' },
    })));
    const { exportJobs } = await import('./exportJobs');
    exportJobs.track('chat', 'Chat');
    await exportJobs.downloadChat('chat', { unavailableAttachmentCount: 2 });
    expect(removeChild).toHaveBeenCalled();
    expect(exportJobs.getSnapshot().find(j => j.id === 'chat')).toMatchObject({ status: 'failed', retryable: true });
  });
});

describe('export expiry', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.resetModules(); });

  it.each([true, false])('never retries expired exports (known at status time %s)', async known => {
    vi.useFakeTimers();
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ status: 'PARTIAL', exportExpired: known }))
      .mockResolvedValueOnce(new Response(null, { status: 410 }));
    vi.stubGlobal('fetch', fetcher);
    const { exportJobs } = await import('./exportJobs');
    exportJobs.start('expired', 'Zip', 'expired.zip', 1000);
    await vi.advanceTimersByTimeAsync(5000);
    const job = exportJobs.getSnapshot().find(j => j.id === 'expired');
    expect(job?.status).toBe('failed');
    expect(job?.error).toMatch(/expired.*new export/i);
    expect(job?.retryable).toBeFalsy();
    await exportJobs.retryDownload('expired');
    expect(fetcher).toHaveBeenCalledTimes(known ? 1 : 2);
  });
});

describe('failed export preparation', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it.each([true, false])('reports the job reference and ignores raw errors (structured %s)', async structured => {
    const id = structured ? 'prepared1' : 'legacy1';
    const diagnostic = structured ? { code: 'ACCESS_DENIED', message: 'Access denied', nextStep: 'Check permissions.' } : undefined;
    const fetcher = vi.fn().mockResolvedValue(Response.json({
      status: 'FAILED', outcome: { diagnostic, summary: 'private' }, errorMessage: 'private',
    }));
    vi.stubGlobal('fetch', fetcher);
    const { exportJobs } = await import('./exportJobs');
    exportJobs.start(id, 'Mail export', 'x.zip', 1);
    const row = () => exportJobs.getSnapshot().find(j => j.id === id);
    await vi.waitFor(() => expect(row()?.status).toBe('failed'));
    expect(row()?.error).toBe((structured ? 'Access denied. Check permissions.' : 'Export failed. Check Activity for details.') + ' Job ' + id);
    expect(row()?.retryable).toBe(false);
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
