import { afterEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { getAuditDetails, getAudits } from '../services/audit';
import { RecoveryAudit, recoveryActions } from './RecoveryAudit';

afterEach(() => vi.unstubAllGlobals());

it.each(Object.keys(recoveryActions))('keeps the identifiers and outcome for %s', async action => {
  const event = {
    id: 'e1', action, resource_type: 'AZURE_SQL_DB', job_id: 'job-1', snapshot_id: 'snap-1',
    outcome: action === 'RESTORE_CANCELLED' ? 'CANCELLED' : 'SUCCESS',
    details: { azure_restore_mode: 'PITR', provider_may_continue: true, unused: 'private' },
  };
  const request = vi.fn().mockResolvedValueOnce(Response.json({ items: [event] }))
    .mockResolvedValueOnce(Response.json(event));
  vi.stubGlobal('fetch', request);
  const { items } = await getAudits({ action });
  expect(request.mock.calls[0][0]).toContain('action=' + action);
  const detail = await getAuditDetails('e1');
  expect(items[0]).toEqual(detail);
  const html = renderToStaticMarkup(<RecoveryAudit event={detail} />);
  for (const value of ['job-1', 'snap-1', 'PITR', event.outcome]) expect(html).toContain(value);
  expect(html).not.toContain('private');
  if (action === 'RESTORE_FAILED') expect(html).toContain('Verify the Azure operation');
  if (action === 'RESTORE_CANCELLED') expect(html).toContain('may still be running');
  if (action === 'RESTORE_PROVIDER_FINISHED') expect(html).toContain('after TM Vault cancelled');
});

it('leaves unrelated audit entries unchanged', () => {
  expect(renderToStaticMarkup(<RecoveryAudit event={{
    id: '1', operation: 'LOGIN_SUCCESS', date: '', actor: 'USER', object: '',
  }} />)).toBe('');
});
