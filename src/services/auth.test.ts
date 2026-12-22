import { afterEach, expect, it, vi } from 'vitest';
import { authService } from './auth';
import { API } from '../config/api';

afterEach(() => vi.unstubAllGlobals());

it('uses cookie authentication without reading or writing token storage', async () => {
  const store = { setItem: vi.fn(), getItem: vi.fn() };
  vi.stubGlobal('localStorage', store);
  const fetch = vi.fn(async () => Response.json({ expiresIn: 60 }));
  vi.stubGlobal('fetch', fetch);
  await authService.handleOAuthCallback('mock-code', 'mock-state');
  await authService.refreshToken();
  expect(fetch).toHaveBeenCalledWith(API.AUTH.CALLBACK, expect.objectContaining({
    method: 'POST', body: JSON.stringify({ code: 'mock-code', state: 'mock-state' }),
  }));
  expect(fetch).toHaveBeenCalledWith(API.AUTH.REFRESH, expect.objectContaining({ method: 'POST', body: '{}' }));
  expect(store.getItem).not.toHaveBeenCalled();
  expect(store.setItem).not.toHaveBeenCalled();
});
