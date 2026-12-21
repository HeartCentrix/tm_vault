import { afterEach, expect, it, vi } from 'vitest';
import { API } from '../config/api';
import contract from './recovery.contract.json';
import { RestoreService, type RestoreJobStatus, type RestoreRequest } from './restore';

const { routes, partial } = contract;
const id = partial.jobId;

afterEach(() => vi.unstubAllGlobals());

it('uses the gateway paths and methods for each restore surface without losing selection scope', async () => {
  const body: RestoreRequest = {
    restoreType: 'IN_PLACE', selectionScope: 'SELECTED', snapshotIds: ['point'],
    itemIds: ['message'], folderPaths: ['Inbox'], excludedItemIds: ['excluded'],
  };
  const fetch = vi.fn<(url: string, options: RequestInit) => Promise<Response>>().mockImplementation(async () => Response.json({ jobId: id }));
  vi.stubGlobal('fetch', fetch);
  for (const [route, trigger] of [
    [routes.restore, RestoreService.triggerRestore],
    [routes.mailbox, RestoreService.triggerMailboxRestore],
    [routes.onedrive, RestoreService.triggerOnedriveRestore],
    [routes.sharepoint, RestoreService.triggerSharepointRestore],
    [routes.entra, RestoreService.triggerEntraRestore],
  ] as const) {
    await trigger(body);
    const [url, options] = fetch.mock.calls.at(-1)!;
    expect(`${options.method} ${url.slice(API.BASE_URL.length)}`).toBe(route);
    expect(JSON.parse(String(options.body))).toEqual(body);
  }
});

it('returns the job service partial outcome and pages history using the requested range', async () => {
  const response: RestoreJobStatus = partial;
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(response))
    .mockResolvedValueOnce(Response.json({ content: [], totalElements: 0, totalPages: 0, size: 10, number: 2 }));
  vi.stubGlobal('fetch', fetch);
  const status = await RestoreService.getRestoreStatus(id);
  expect(status.outcome?.failedCount).toBe(2);
  expect(status.outcome?.manualActions).toEqual(['Review two messages.']);
  await RestoreService.getRestoreHistory(2, 10);
  expect(fetch.mock.calls).toEqual([
    [API.BASE_URL + routes.status.slice(4).replace('{job_id}', id)],
    [API.BASE_URL + routes.history.slice(4) + '?page=2&size=10', { signal: undefined }],
  ]);
});

it('builds export, chat and cancellation links from the same route contract', async () => {
  const job = '{job_id}';
  for (const [route, url] of [
    [routes.export, API.EXPORT.TRIGGER], [routes.exportStatus, API.EXPORT.STATUS(job)],
    [routes.download, await RestoreService.getExportDownloadUrl(job)],
    [routes.chat, API.EXPORT.CHAT.TRIGGER], [routes.estimate, API.EXPORT.CHAT.ESTIMATE],
    [routes.chatStatus, API.EXPORT.CHAT.STATUS(job)], [routes.cancelChat, API.EXPORT.CHAT.CANCEL(job)],
    [routes.cancel, API.JOBS.CANCEL(job)],
  ]) expect(url).toBe(API.BASE_URL + route.split(' ')[1]);
});

it('refuses history from older services that ignore tenant scope', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ content: [] })));
  await expect(RestoreService.getRestoreHistory(1, 10, 'tenant')).rejects.toThrow('Tenant-scoped');
});
