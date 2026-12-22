import { afterEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { getAudits, getAuditDetails } from '../services/audit';
import { AdminAudit } from './AdminAudit';

afterEach(() => vi.unstubAllGlobals());

it.each([true, false])('separates request outcome from saved changes (committed %s)', async committed => {
  const event = {
    action: 'PUT /api/v1/access-groups/{id}', outcome: committed ? 'SUCCESS' : 'FAILURE',
    id: 'example', tenant_id: 'tenant-one', details: {
      status: committed ? 200 : 403, path: '/api/v1/access-groups/group-one',
      admin_change: {
        operation: 'Update access group', write_count: committed ? 22 : 0,
        changes: committed ? [{ table: 'access_groups', kind: 'update', fields: ['member_ids'], value: 'private' }] : [],
      },
    },
  };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({ items: [event] }))
    .mockResolvedValueOnce(Response.json(event)));
  const { items } = await getAudits({ action: "ADMIN_CHANGES" });
  expect(vi.mocked(fetch).mock.calls[0][0]).toContain("action=ADMIN_CHANGES");
  const detail = await getAuditDetails('example');
  expect(detail).toEqual(items[0]);
  expect(detail.operation).toBe(event.action);
  const html = renderToStaticMarkup(<AdminAudit event={detail} />);
  for (const field of ['Update access group', 'tenant-one', 'group-one', event.outcome]) expect(html).toContain(field);
  expect(html).toContain(committed ? 'Showing 1 of 22 writes' : 'No confirmed writes recorded');
  expect(html.includes('member_ids')).toBe(committed);
  expect(html).not.toContain('private');
});

it('leaves historical and recovery events alone', () => {
  expect(renderToStaticMarkup(<AdminAudit event={{
    id: '1', date: '', operation: 'RESTORE_FAILED', actor: 'USER', object: 'mail', details: 'legacy',
  }} />)).toBe('');
});
