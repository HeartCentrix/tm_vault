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
