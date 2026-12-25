import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ToastCard } from './ExportToasts';
import type { ExportJob } from '../services/exportJobs';

const job: ExportJob = { id: 'j1', label: 'Mail export', status: 'ready', startedAt: 0, partial: true };

// A PARTIAL export's toast says why (the job's outcome summary), not only "see Activity".
describe('ExportToasts PARTIAL note', () => {
  it('shows the server reason when there is one', () => {
    const html = renderToStaticMarkup(<ToastCard job={{ ...job, reason: '1 of 6 items failed · blob missing' }} now={0} />);
    expect(html).toContain('Downloading — see your browser’s downloads · Some items could not be exported: 1 of 6 items failed · blob missing');
  });

  it('keeps the generic note without a reason', () => {
    expect(renderToStaticMarkup(<ToastCard job={job} now={0} />))
      .toContain('Downloading — see your browser’s downloads · some items could not be exported (see Activity)');
  });
});

// The file streams through the browser's own downloader; the tab never holds it, so never claim "Downloaded".
describe('ExportToasts wording', () => {
  it('says the server is preparing while the job runs, then points at the browser downloads', () => {
    expect(renderToStaticMarkup(<ToastCard job={{ ...job, status: 'running', partial: false }} now={65_000} />))
      .toContain('Preparing export… 1:05');
    const ready = renderToStaticMarkup(<ToastCard job={{ ...job, partial: false }} now={0} />);
    expect(ready).toContain('Downloading — see your browser’s downloads');
    expect(ready).not.toContain('Downloaded');
  });
});

// A download queued for a free server slot says so, instead of "Preparing" at a flat 5%.
describe('ExportToasts waiting for a slot', () => {
  it('says it is waiting for a free download slot and will start by itself', () => {
    const html = renderToStaticMarkup(<ToastCard job={{ ...job, status: 'running', partial: false, waiting: true }} now={65_000} />);
    expect(html).toContain('Waiting for a free download slot… 1:05 — starts automatically');
    expect(html).not.toContain('Preparing export');
  });
});

it('distinguishes pending cancellation from an actionable retry', () => {
  const active: ExportJob = { ...job, status: 'running', partial: false };
  const pending = renderToStaticMarkup(<ToastCard job={{ ...active, cancelling: true }} now={0} />);
  expect(pending).toContain('Cancelling export');
  expect(pending).toContain('disabled');
  expect(pending).not.toContain('Preparing export');
  const retry = renderToStaticMarkup(<ToastCard job={{ ...active, cancelError: 'Try again' }} now={0} />);
  expect(retry).toContain('Retry cancellation');
  expect(retry).toContain('Try again');
  expect(retry).not.toContain('disabled');
});

it('offers retry only for recoverable file transfers', () => {
  const failed: ExportJob = { ...job, status: 'failed', error: 'Storage unavailable' };
  expect(renderToStaticMarkup(<ToastCard job={failed} now={0} />)).not.toContain('Retry download');
  expect(renderToStaticMarkup(<ToastCard job={{ ...failed, retryable: true }} now={0} />)).toContain('Retry download');
});
