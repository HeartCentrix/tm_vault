import { afterEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { downloadAuditCSV, getAudits, getAuditDetails } from '../services/audit';
import { RetentionAudit } from './RetentionAudit';

const run = '31702932-58b6-40aa-a171-7b108313feab';
afterEach(() => vi.unstubAllGlobals());

it('scopes the audit list and CSV to one retention run', async () => {
  const request = vi.fn().mockResolvedValueOnce(Response.json({ items: [] }))
    .mockResolvedValueOnce(new Response('events'));
  vi.stubGlobal('fetch', request);
  const params = { action: 'RETENTION', retentionRunId: run };
  await getAudits(params);
  await downloadAuditCSV(params);
  for (const [url] of request.mock.calls) {
    expect(url).toContain('action=RETENTION&retentionRunId=' + run);
  }
});

it.each([
  ['RETENTION_RUN', { dry_run: true, held: 1, would_delete: 2, deleted_snapshots: 0 },
    ['Dry run', 'Held or locked', 'Would delete snapshots', '>0<']],
  ['RETENTION_RUN', { committed_batches_only: true, expired_items: 1 },
    ['previously committed batches', 'Items expired']],
  ['RETENTION_RUN', { deferred_snapshots: 3, no_policies: true },
    ['Deferred snapshots', 'No retention policy']],
  ['RETENTION_SNAPSHOT_DELETED', { retention_mode: 'GFS', policy_name: 'Gold', rule: { gfs_monthly_count: 12 }, reason: 'outside GFS window' },
    ['GFS', 'Gold', 'outside GFS window', 'Monthly points', '>12<']],
  ['RETENTION_ITEMS_EXPIRED', { basis: 'ITEM_DATE', expired_items: 4, rule: { item_retention_days: 30 } },
    ['ITEM_DATE', 'Items expired', '30']],
] as const)('shows retention evidence for %s', async (action, details, fields) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
    action, tenant_id: 'tenant-one', snapshot_id: 'snap-one',
    details: { ...details, run_id: run, unused: 'private' },
  })));
  const event = await getAuditDetails('event');
  const html = renderToStaticMarkup(<RetentionAudit event={event} onRun={vi.fn()} />);
  for (const value of [...fields, run, 'tenant-one', 'snap-one', 'View all events']) expect(html).toContain(value);
  expect(html).not.toContain('private');
});

it('keeps older records readable without a run link', () => {
  const event = { operation: 'RETENTION_SNAPSHOT_DELETED', details: 'legacy', id: '1',
    date: '', actor: 'SYSTEM', object: 'resource', snapshotId: 'old-snapshot' };
  const html = renderToStaticMarkup(<RetentionAudit event={event} onRun={vi.fn()} />);
  expect(html).toContain('old-snapshot');
  expect(html).not.toContain('View all events');
});
