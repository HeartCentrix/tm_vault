import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ActivityRow } from './ActivityRow';
import type { ActivityItem } from '../services/activity';

const item: ActivityItem = {
  id: 'job-a', jobIds: ['job-a'], operation: 'BACKUP', object: 'Mailbox',
  start_time: '2026-11-02T00:00:00', finish_time: '', status: 'Done', details: 'Completed',
};

const render = (row: ActivityItem) => renderToStaticMarkup(
  <table><tbody><ActivityRow
    item={row} displayedProgressPct={100} formatDate={value => value}
    renderStatusIcon={status => <span data-status={status}>{status}</span>}
  /></tbody></table>,
);

describe('Activity copy progress', () => {
  it('preserves legacy rows and completed copy summaries', () => {
    expect(render({ ...item, copy_work: null })).toBe(render(item));
    expect(render({ ...item, copy_work: { state: 'COMPLETE', committed_rows: 12 } })).toBe(render(item));
  });

  it.each([
    ['CAPTURING', 'Capturing backup data'],
    ['QUEUED', 'Waiting for backup processing capacity'],
    ['RUNNING', 'Preparing backup records'],
    ['WAITING_RESUME', 'Finalizing backup'],
  ])('shows %s without presenting premature completion', (state, label) => {
    const row = { ...item, copy_work: { state, pending_tasks: 1, committed_rows: 12 } };
    const html = render(row);
    expect(html).toContain(label);
    expect(html).toContain('12 records prepared');
    expect(html).toContain('data-status="In Progress"');
    expect(html).not.toContain('100%');
    expect(row.status).toBe('Done');
  });

  it('shows partial capture when required copy failed after useful content was captured', () => {
    const row = { ...item, copy_work: { state: 'FAILED', committed_rows: 12, failed_tasks: 1 } };
    const html = render(row);
    expect(html).toContain('data-status="Partial"');
    expect(html).toContain('Backup records are incomplete');
    expect(html).not.toContain('data-status="Done"');
    expect(row.status).toBe('Done');
  });

  it('recognizes capture outside the copy task counters', () => {
    expect(render({ ...item, bytesDone: 64, copy_work: { state: 'FAILED', committed_rows: 0 } }))
      .toContain('data-status="Partial"');
  });

  it('shows failure when no useful content was captured', () => {
    expect(render({ ...item, copy_work: { state: 'FAILED', committed_rows: 0 } }))
      .toContain('data-status="Failed"');
  });

  it('preserves an existing partial capture when copy counters are empty', () => {
    expect(render({ ...item, status: 'Partial', copy_work: { state: 'FAILED', committed_rows: 0 } }))
      .toContain('data-status="Partial"');
  });

  it('preserves cancellation and omits technical summary details', () => {
    const html = render({ ...item, status: 'Canceled', copy_work: {
      state: 'FAILED', committed_rows: 1, gap_counts: { private_query_or_identifier: 1 },
    } });
    expect(html).toContain('data-status="Canceled"');
    expect(html).not.toContain('private_query_or_identifier');
  });
});

describe('Activity provider progress', () => {
  it.each([
    ['WAITING', 'Waiting for Microsoft; backup will resume automatically'],
    ['RUNNING', 'Capturing backup data'],
    ['SETTLING', 'Finalizing backup'],
  ])('keeps %s provider work active without changing captured bytes', (state, label) => {
    const row = { ...item, bytesDone: 4096, provider_work: { state, pending_leaves: 1 } };
    const html = render(row);
    expect(html).toContain(label);
    expect(html).toContain('data-status="In Progress"');
    expect(html).not.toContain('100%');
    expect(row.bytesDone).toBe(4096);
    expect(row.status).toBe('Done');
  });

  it('preserves cancellation while showing truthful failed coverage', () => {
    expect(render({ ...item, status: 'Canceled', provider_work: { state: 'WAITING' } }))
      .toContain('data-status="Canceled"');
    expect(render({ ...item, bytesDone: 1024, provider_work: { state: 'INCOMPLETE' } }))
      .toContain('data-status="Partial"');
    expect(render({ ...item, provider_work: { state: 'COMPLETE' } })).toBe(render(item));
  });
});

describe('Activity unavailable attachments', () => {
  const exportRow: ActivityItem = { ...item, operation: 'EXPORT', details: 'Completed' };

  it('shows a warning note on a finished export with uncaptured attachments', () => {
    const html = render({ ...exportRow, unavailable_attachment_count: 3 });
    expect(html).toContain('Exported with 3 unavailable attachments: not captured at backup time');
    expect(html).toContain('activity-row-warning-chip');
    expect(html).toContain('data-status="Done"');
  });

  it('shows nothing extra when the count is absent or zero', () => {
    expect(render({ ...exportRow, unavailable_attachment_count: 0 })).toBe(render(exportRow));
    expect(render(exportRow)).not.toContain('unavailable attachment');
  });
});

describe('Activity drilldown by keyboard', () => {
  it('a row that opens a drilldown takes focus and says so; other rows do not', () => {
    const html = render({ ...item, batchId: 'b1' });
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(render(item)).not.toContain('tabindex');
  });
});

describe('a run that left something out', () => {
  const run: ActivityItem = { ...item, batchId: 'b1', details: '1.2 GB backed up' };
  const sentence = 'Not in this backup: 3 refused or limited by Microsoft. Most: 3 files Microsoft refused on every backup.';
  const left = { exclusionSides: { microsoft: 3, none: 24 }, exclusionSummary: sentence };

  it('does not read plain Done, and says how much and whose side in words', () => {
    const html = render({ ...run, ...left });
    expect(html).toContain('data-status="Completed with exclusions"');
    expect(html).not.toContain('Done');
    expect(html).toContain('1.2 GB backed up');
    expect(html).toContain(sentence);
  });

  it('Partial and Failed stay what they are and say it too; a running one says nothing yet', () => {
    for (const status of ['Partial', 'Failed'] as const) {
      const html = render({ ...run, ...left, status });
      expect(html).toContain(`data-status="${status}"`);
      expect(html).toContain(sentence);
    }
    expect(render({ ...run, ...left, status: 'In Progress' })).not.toContain('Not in this backup');
  });

  it('a run of an older build only knows that there is something: the row says where to look, and blames nobody', () => {
    const html = render({ ...run, hasExclusions: true, exclusionCount: 2 });
    expect(html).toContain('Something may have been left out. Open the run to see.');
    expect(html).toContain('data-status="Done"');   // not known to be missing: may be kept links only
    expect(html).not.toMatch(/link|exclusions/i);
    expect(render({ ...run, ...left, hasExclusions: true })).not.toContain('Open the run');
    expect(render({ ...run, status: 'In Progress', hasExclusions: true })).not.toContain('Open the run');
  });

  it('the sentence leaves out the count of kept links, and keeps one without links', () => {
    const summary = (rest: string) => render({ ...run, ...left, exclusionSummary: sentence + rest });
    for (const rest of [' Not counted: 1 link with nothing to back up.', ' Not counted: 1,024 links, 2 mails and 1 folder with nothing to back up.']) {
      expect(summary(rest)).toBe(summary(''));
    }
    expect(summary(' Not counted: 1 folder with nothing to back up.')).toContain('Not counted: 1 folder');
    const refused = 'Missing or incomplete in this backup: 2 links refused or limited by Microsoft. Most: 2 links Microsoft refuses to give the address of.';
    expect(render({ ...run, ...left, exclusionSummary: refused })).toContain(refused);
  });

  it('is as before when nothing is missing: kept links only, nothing at all, or an older backend', () => {
    const before = render(run);
    expect(before).toContain('data-status="Done"');
    expect(render({ ...run, hasExclusions: true, exclusionSides: { none: 24 }, exclusionSummary: 'Nothing failed; 24 noted that hold nothing to back up.' })).toBe(before);
    expect(render({ ...run, exclusionSides: {}, exclusionSummary: null })).toBe(before);
  });
});

describe('the dash in the Details cell', () => {
  const bare: ActivityItem = { ...item, details: undefined };
  const cell = (over: Partial<ActivityItem>) => /<td class="details-cell">.*<\/td>/s.exec(render({ ...bare, ...over }))![0];

  it('stands for an empty cell', () => {
    expect(cell({})).toContain('<span>—</span>');
  });

  it.each<[string, Partial<ActivityItem>, string]>([
    ['what was left out', { exclusionSides: { tenant: 1 }, exclusionSummary: 'One file.' }, 'One file.'],
    ['a warning', { warnings: { partial: 1 } }, '1 partial'],
    ['a license skip', { warnings: { skipped_no_license: 2 } }, '2 skipped (no license)'],
    ['unavailable attachments', { operation: 'EXPORT', unavailable_attachment_count: 3 }, '3 unavailable attachments'],
    ['progress', { status: 'In Progress' }, '100%'],
    ['a download deadline', { operation: 'EXPORT', exportExpiresAt: '2026-01-02' }, 'Download expires'],
    ['an expired export', { operation: 'EXPORT', exportExpired: true }, 'Export expired'],
  ])('is gone beside %s', (_, over, words) => {
    expect(cell(over)).toContain(words);
    expect(cell(over)).not.toContain('<span>—</span>');
  });
});

it('shows export expiry separately from the original outcome', () => {
  const row = { ...item, operation: 'EXPORT', exportExpiresAt: '2026-01-02T00:00:00+00:00' };
  const expired = render({ ...row, exportExpired: true });
  expect(expired).toContain('Export expired');
  expect(expired).toContain('Completed');
  expect(expired).toContain('data-status="Done"');
  expect(render({ ...row, exportExpired: false })).toContain('Download expires');
  expect(render(item)).not.toContain('expires');
});

it('keeps audit-based download IDs out of job cancellation controls', () => {
  const row: ActivityItem = { ...item, operation: 'DOWNLOAD', status: 'In Progress' };
  const html = renderToStaticMarkup(
    <table><tbody><ActivityRow item={row} displayedProgressPct={null} formatDate={value => value}
      renderStatusIcon={(status, jobId) => <span>{jobId ? 'Cancel job' : status}</span>}
    /></tbody></table>,
  );
  expect(html).toContain('In Progress');
  expect(html).not.toContain('Cancel job');
});

describe('partial result explanations', () => {
  it('shows the reason for a legacy partial backup instead of a clean completion', () => {
    const html = render({ ...item, warnings: { partial: 2, sample: 'Two folders could not be read' } });
    expect(html).toContain('data-status="Partial"');
    expect(html).toContain('Two folders could not be read');
    expect(html).not.toContain('Completed');
  });

  it('keeps byte totals and flags a missing reason', () => {
    const html = render({ ...item, warnings: { failed: 1 }, details: '4 GiB backed up' });
    expect(html).toContain('4 GiB backed up · Snapshot reason unavailable');
  });

  it.each(['RESTORE', 'EXPORT'])('shows %s item failures without the old completion prefix', operation => {
    const html = render({ ...item, operation, status: 'Partial', details: 'Completed · 2 of 6 items failed · Access denied' });
    expect(html).toContain('2 of 6 items failed · Access denied');
    expect(html).not.toContain('Completed');
  });
});

it('retains durable partial evidence when copy and provider processing both failed', () => {
  const html = render({ ...item, warnings: { partial: 1 }, details: 'Mail folder incomplete',
    copy_work: { state: 'FAILED' }, provider_work: { state: 'INCOMPLETE' } });
  expect(html).toContain('data-status="Partial"');
  expect(html).toContain('Backup records are incomplete');
  expect(html).toContain('Some backup content could not be captured');
  expect(html).toContain('Mail folder incomplete');
});

it('shows the manual backup initiator separately from the protected mailbox', () => {
  expect(render({ ...item, actorEmail: 'admin@example.invalid' })).toContain('Requested by admin@example.invalid');
  expect(render(item)).not.toContain('Requested by');
});

describe('an unfinished run that says what is missing', () => {
  // The batch API sends such a run as Done with a warning count.
  const row: ActivityItem = { ...item, batchId: 'b1', warnings: { partial: 1 },
    exclusionSides: { backup: 2 }, exclusionSummary: '2 folders could not be finished.' };

  it('reads Partial, keeps the size, and does not call the reason unavailable beside it', () => {
    const html = render({ ...row, details: '4 GiB backed up' });
    expect(html).toContain('data-status="Partial"');
    expect(html).toContain('<span>4 GiB backed up</span><span>2 folders could not be finished.</span>');
    expect(html).toContain('1 partial · 0 failed');
    expect(html).not.toContain('unavailable');
  });

  it.each([null, { partial: 0, failed: 0 }, { skipped_no_license: 1 }])('stays Completed with exclusions when nothing is unfinished (%o)', warnings => {
    const html = render({ ...row, warnings, exclusionSides: { microsoft: 2 } });
    expect(html).toContain('data-status="Completed with exclusions"');
    expect(html).not.toContain('Partial');
  });

  it('does not say Completed when nothing was stored', () => {
    const html = render(row);
    expect(html).toContain('2 folders could not be finished.');
    expect(html).not.toMatch(/Completed|unavailable|—/);
  });

  it('still says the reason is unavailable when the server sent no sentence', () => {
    expect(render({ ...row, exclusionSummary: null })).toContain('Snapshot reason unavailable');
  });
});
