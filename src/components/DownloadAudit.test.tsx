import { downloadActions } from '../services/downloadActions';
import { afterEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { getAuditDetails, getAudits } from '../services/audit';
import { DownloadAudit } from './DownloadAudit';

afterEach(() => vi.unstubAllGlobals());

it.each(Object.keys(downloadActions))('filters and displays %s', async action => {
  const event = {
    id: 'e1', action, job_id: 'job-1', snapshot_id: 'snap-1',
    outcome: action.endsWith('CANCELLED') ? 'CANCELLED' : action.endsWith('DOWNLOADED') ? 'SUCCESS' : 'FAILURE',
    details: { filename: 'Report.docx', itemId: 'item-1', download_id: 'download-1',
      bytes_sent: 0, byteSize: 999, reason: 'private-error', blobPath: 'private-location' },
  };
  const request = vi.fn().mockResolvedValueOnce(Response.json({ items: [event] }))
    .mockResolvedValueOnce(Response.json(event));
  vi.stubGlobal('fetch', request);
  const { items } = await getAudits({ action });
  expect(request.mock.calls[0][0]).toContain('action=' + action);
  const detail = await getAuditDetails('e1');
  expect(items[0]).toEqual(detail);
  const html = renderToStaticMarkup(<DownloadAudit event={detail} />);
  for (const value of ['job-1', 'snap-1', 'item-1', 'download-1', 'Report.docx', '>0<', event.outcome])
    expect(html).toContain(value);
  expect(html).not.toMatch(/private|999/);
});

it('shows safe export failure details and handles legacy records', () => {
  const event = { id: '1', operation: 'EXPORT_DOWNLOAD_FAILED', date: '', actor: 'USER',
    object: '', jobId: 'job-1', details: JSON.stringify({ reason: 'EXPORT_EXPIRED', bytesSent: 23 }) };
  const html = renderToStaticMarkup(<DownloadAudit event={event} />);
  expect(html).toContain('Export expired');
  expect(html).toContain('>23<');
  expect(renderToStaticMarkup(<DownloadAudit event={{ ...event, details: 'invalid' }} />)).toContain('job-1');
  expect(renderToStaticMarkup(<DownloadAudit event={{ ...event, operation: 'LOGIN_SUCCESS' }} />)).toBe('');
});
