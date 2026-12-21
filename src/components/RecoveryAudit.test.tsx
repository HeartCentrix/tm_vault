import { exportActions, recoveryActions } from '../services/recoveryActions';
import { afterEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { getAuditDetails, getAudits } from '../services/audit';
import { RecoveryAudit } from './RecoveryAudit';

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

it.each(['RESTORE_COMPLETED', 'RESTORE_FAILED', 'RESTORE_CANCELLED'])('shows Microsoft 365 scope for %s', async action => {
  const event = {
    id: 'e1', action, resource_type: 'USER_ONEDRIVE', job_id: 'job-1', snapshot_id: 'point-1',
    actor_email: 'operator@example.invalid',
    outcome: action === 'RESTORE_COMPLETED' ? 'PARTIAL' : action === 'RESTORE_FAILED' ? 'FAILURE' : 'CANCELLED',
    details: { restore_type: 'CROSS_USER', destination_resource_id: 'drive-2', snapshot_count: 2,
      item_count: 0, folder_count: 3, error: 'private',
      ...(action === 'RESTORE_CANCELLED' ? { provider_may_continue: true }
        : action === 'RESTORE_FAILED' ? { stage: 'dispatch' } : { restored_count: 12, failed_count: 1 }) },
  };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json(event)));
  const detail = await getAuditDetails('e1');
  expect(detail.actor_email).toEqual(event.actor_email);
  const html = renderToStaticMarkup(<RecoveryAudit event={detail} />);
  for (const value of ['job-1', 'point-1', 'drive-2', 'CROSS USER', '>0<', '>3<', '>2<', event.outcome])
    expect(html).toContain(value);
  expect(html).not.toMatch(/private|Azure/);
  if (action === 'RESTORE_CANCELLED') expect(html).toContain('Check Microsoft 365');
  if (action === 'RESTORE_FAILED') expect(html).toContain('could not queue');
  if (action === 'RESTORE_COMPLETED') expect(html).toMatch(/Restored.*>12<.*Failed.*>1</);
});

it.each(Object.keys(exportActions))('keeps preparation separate from download for %s', async action => {
  const event = { id: 'e', action, job_id: 'j1', snapshot_id: 'point-1',
    details: { restore_type: 'EXPORT_ZIP', exported_count: 17, failed_count: 0, stage: 'dispatch',
      unavailable_attachment_count: 2, signed_url: 'private' } };
  const request = vi.fn().mockResolvedValueOnce(Response.json({ items: [event] }));
  vi.stubGlobal('fetch', request);
  const { items } = await getAudits({ action });
  expect(request.mock.calls[0][0]).toContain('action=' + action);
  const html = renderToStaticMarkup(<RecoveryAudit event={items[0]} />);
  for (const value of ['Export type', 'EXPORT ZIP', 'j1', 'point-1', '>17<', '>0<', '>2<'])
    expect(html).toContain(value);
  if (action.endsWith('_FAILED')) expect(html).toContain('could not queue this export');
  expect(html).not.toMatch(/private|Recovery mode|download/i);
});
