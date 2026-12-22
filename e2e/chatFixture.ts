import type { Page } from '@playwright/test';
import { baseURL } from './origin';

export const tenant = '10000000-0000-0000-0000-000000000001';
export const resource = '20000000-0000-0000-0000-000000000001';
export const child = '20000000-0000-0000-0000-000000000002';
export const snapshot = '30000000-0000-0000-0000-000000000001';
export const routePath = `/tenants/${tenant}/m365/protection/recovery?resourceId=${resource}&tab=chats`;

export async function fixture(page: Page, { many = false, holdChatA, holdOlder }: { many?: boolean; holdChatA?: Promise<void>; holdOlder?: Promise<void> } = {}) {
  const requests: Array<{ path: string; method: string; body: Record<string, unknown> | null; query: URLSearchParams }> = [];
  await page.addInitScript(() => {
    localStorage.setItem('user', JSON.stringify({ id: 'qa-user', email: 'qa@example.invalid',
      name: 'Synthetic QA', roles: ['SUPER_ADMIN'] }));
  });
  await page.route('**/api/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const body = request.postDataJSON();
    requests.push({ path, method: request.method(), body, query: url.searchParams });
    const headers = { 'Access-Control-Allow-Origin': baseURL,
      'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': 'content-type,idempotency-key' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    let data: unknown = {};
    let status = 200;
    if (path.endsWith('/tenants')) data = [{ id: tenant, displayName: 'Synthetic tenant', display_name: 'Synthetic tenant', type: 'M365', status: 'ACTIVE' }];
    else if (path.includes('/tenants/')) data = { id: tenant, displayName: 'Synthetic tenant', display_name: 'Synthetic tenant', type: 'M365', status: 'ACTIVE' };
    else if (path.endsWith('/auth/me')) data = { id: 'qa-user', email: 'qa@example.invalid', roles: ['SUPER_ADMIN'] };
    else if (path.endsWith('/with-backups')) data = { items: [{ id: resource, tenant_id: tenant,
      kind: 'entra_user', provider: 'm365', name: 'Synthetic person', email: 'person@example.invalid',
      data: {}, storage_bytes: 100, snapshot_count: 1, total_items: 2 }] };
    else if (path.endsWith('/content-snapshots')) data = { resourceId: resource, snapshotCount: 1,
      byContent: { chats: { snapshotId: snapshot, childResourceId: child, itemCount: 2,
        bytesTotal: 100, createdAt: '2026-11-01T10:00:00Z' }, mail: null, contacts: null,
        calendar: null, onedrive: null, archive: null } };
    else if (path.endsWith('/storage-summary')) data = { resourceId: resource, subtreeSize: 100,
      totalBytes: 100, deltas: { week: 0, month: 0, year: 0 }, dailySeries: [] };
    else if (path.endsWith('/snapshots')) data = { content: [{ id: snapshot, resourceId: child,
      createdAt: '2026-11-01T10:00:00Z', size: 100, status: 'COMPLETED', type: 'FULL', itemCount: 2 }],
      totalElements: 1, totalPages: 1, size: 20, number: 1 };
    else if (path.endsWith('/chats/groups')) {
      const groups = many
        ? Array.from({ length: 501 }, (_, index) => ({ chatId: `chat-${index}`,
          displayName: index === 0 || index === 500 ? 'Planning' : `Conversation ${index}`,
          folderPath: index === 0 || index === 500 ? 'chats/Planning' : `chats/Conversation ${index}`, count: 1 }))
        : ['chat-a', 'chat-b'].map(chatId => ({ chatId, displayName: 'Planning', folderPath: 'chats/Planning', count: 2 }));
      const pageNumber = Number(url.searchParams.get('page') || 1);
      const size = Number(url.searchParams.get('size') || 500);
      data = { content: groups.slice((pageNumber - 1) * size, pageNumber * size),
        total: groups.length, page: pageNumber, size, hasMore: pageNumber * size < groups.length };
    } else if (path.endsWith('/chats')) {
      const chatId = url.searchParams.get('chatId');
      const paged = chatId === 'chat-a' && !!holdOlder;
      if (paged && url.searchParams.get('page') === '2') await holdOlder;
      if (chatId === 'chat-a' && holdChatA) await holdChatA;
      if (!chatId && url.searchParams.has('folder')) {
        data = { detail: { error: 'AMBIGUOUS_CHAT_PATH' } }; status = 400;
      } else {
        const id = chatId || (many ? 'chat-0' : 'chat-a');
        const older = paged && url.searchParams.get('page') === '2';
        const messageId = older ? 'older-message' : `message-${id}`;
        data = { content: [{ id: messageId, snapshotId: snapshot, externalId: messageId,
          itemType: 'TEAMS_CHAT_MESSAGE', name: 'Sender', chatId: id, sender: 'Sender', chatTopic: 'Planning',
          body: `Message from ${id}`, bodyContentType: 'text', folderPath: 'chats/Planning', contentSize: 10,
          metadata: { chatId: id, raw: { body: { content: `Message from ${id}`, contentType: 'text' } } },
          createdAt: '2026-11-01T10:00:00Z', isDeleted: false }], totalElements: paged ? 2 : 1, totalPages: paged ? 2 : 1, size: 50, number: 1 };
      }
    } else if (path.endsWith('/exports/chat/estimate')) data = { messages: 2, attachmentBytes: 0,
      estimatedZipBytes: 20, layoutMode: body?.chatId ? 'single_thread' : 'per_message', softCapExceeded: false, hardCapExceeded: false };
    else if (path.endsWith('/exports/chat')) data = { jobId: '40000000-0000-0000-0000-000000000001',
      estimatedMessages: 2, estimatedBytes: 20, softCapWarning: false };
    else if (path.includes('/exports/chat/')) data = { status: 'RUNNING' };
    return route.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(data) });
  });
  return requests;
}
