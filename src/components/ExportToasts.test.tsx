import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ToastCard } from './ExportToasts';
import type { ExportJob } from '../services/exportJobs';

const job: ExportJob = { id: 'j1', label: 'Mail export', status: 'ready', startedAt: 0, partial: true };

// A PARTIAL export's toast says why (the job's outcome summary), not only "see Activity".
describe('ExportToasts PARTIAL note', () => {
  it('shows the server reason when there is one', () => {
    const html = renderToStaticMarkup(<ToastCard job={{ ...job, reason: '1 of 6 items failed · blob missing' }} now={0} />);
    expect(html).toContain('Downloaded · Some items could not be exported: 1 of 6 items failed · blob missing');
  });

  it('keeps the generic note without a reason', () => {
    expect(renderToStaticMarkup(<ToastCard job={job} now={0} />))
      .toContain('Downloaded · some items could not be exported (see Activity)');
  });
});
