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
