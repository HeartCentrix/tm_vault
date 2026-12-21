import { afterEach, expect, it, vi } from 'vitest';
import { RecoveryService } from './recovery';

function subscribe() {
  vi.useFakeTimers();
  const source = Object.assign(new EventTarget(), { close: vi.fn() });
  vi.stubGlobal('EventSource', class { constructor() { return source; } });
  vi.stubGlobal('window', globalThis);
  const callbacks = { onProgress: vi.fn(), onError: vi.fn(), onComplete: vi.fn() };
  const stop = RecoveryService.subscribeChatExportStatus('chat', callbacks);
  return { source, stop, ...callbacks };
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('stops chat status fallback on access denial', async () => {
  const { source, onError, onComplete } = subscribe();
  const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 403 }));
  vi.stubGlobal('fetch', fetcher);
  source.dispatchEvent(new Event('error'));
  await vi.advanceTimersByTimeAsync(8000);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(onError).toHaveBeenCalledOnce();
  expect(onComplete).not.toHaveBeenCalled();
});

it('does not hand off an invalid completion event or a late event after cancellation', () => {
  const { source, stop, onError, onComplete } = subscribe();
  source.dispatchEvent(new MessageEvent('complete', { data: 'invalid' }));
  expect(onError).toHaveBeenCalledOnce();
  stop();
  source.dispatchEvent(new MessageEvent('complete', { data: '{}' }));
  expect(onComplete).not.toHaveBeenCalled();
});

it('uses the chat worker error event without starting another status loop', async () => {
  const { source, onError } = subscribe();
  const fetcher = vi.fn().mockResolvedValue(Response.json({ status: 'RUNNING' }));
  vi.stubGlobal('fetch', fetcher);
  source.dispatchEvent(new MessageEvent('error', { data: '{"code":"EXPORT_FAILED"}' }));
  await vi.advanceTimersByTimeAsync(4000);
  expect(fetcher).not.toHaveBeenCalled();
  expect(onError).toHaveBeenCalledWith({ code: 'Export failed. Check Activity for details. Job chat' });
});

it.each(['fallback', 'event'])('reports chat expiry through %s', async transport => {
  const { source, onError, onComplete } = subscribe();
  if (transport === 'fallback') {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ status: 'COMPLETED', exportExpired: true })));
    source.dispatchEvent(new Event('error'));
    await vi.advanceTimersByTimeAsync(4000);
  } else {
    source.dispatchEvent(new MessageEvent('error', { data: '{"code":"EXPORT_EXPIRED"}' }));
  }
  expect(onComplete).not.toHaveBeenCalled();
  expect(onError).toHaveBeenCalledWith({ code: expect.stringMatching(/expired.*new export/i) });
});

it.each(['fallback', 'event'])('shows safe chat diagnostics through %s', async transport => {
  const { source, onError } = subscribe();
  const error = { code: 'INTEGRITY', message: 'Integrity check failed', nextStep: 'Verify the snapshot.' };
  if (transport === 'fallback') {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ status: 'FAILED', error })));
    source.dispatchEvent(new Event('error'));
    await vi.advanceTimersByTimeAsync(2100);
  } else {
    source.dispatchEvent(new MessageEvent('error', { data: JSON.stringify(error) }));
  }
  expect(onError).toHaveBeenCalledWith({ code: 'Integrity check failed. Verify the snapshot. Job chat' });
});
