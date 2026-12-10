import { describe, it, expect } from 'vitest';
import { backupTag, runTag, countLabel, bytesLabel, affectedLabel, gapKindLabel, attachmentsSkippedLabel } from './activityLabels';

const fmt = (n: number) => `${n} B`;

describe('backupTag', () => {
  it('Full on a first backup, Incremental otherwise', () => {
    expect(backupTag({ status: 'COMPLETED', firstBackup: true })).toBe('Full');
    expect(backupTag({ status: 'IN_PROGRESS', firstBackup: false })).toBe('Incremental');
    expect(backupTag({ status: 'PARTIAL', firstBackup: false })).toBe('Incremental');
  });

  it('no tag for rows that did not run or an older backend', () => {
    for (const status of ['NOT_IN_RUN', 'SKIPPED', 'SKIPPED_NO_LICENSE', undefined]) {
      expect(backupTag({ status, firstBackup: true })).toBeNull();
    }
    expect(backupTag({ status: 'COMPLETED' })).toBeNull();
  });
});

describe('runTag', () => {
  const r = (kids: object[]) => [{ type: 'ENTRA_USER', status: 'COMPLETED', firstBackup: true, children: kids }];
  it('Full only when every participating workload is a first backup', () => {
    expect(runTag(r([{ status: 'COMPLETED', firstBackup: true }, { status: 'NOT_IN_RUN' }]))).toBe('Full');
  });
  it('Incremental when none are, with a count when mixed', () => {
    expect(runTag(r([{ status: 'COMPLETED', firstBackup: false }]))).toBe('Incremental');
    expect(runTag(r([
      { status: 'COMPLETED', firstBackup: false },
      { status: 'COMPLETED', firstBackup: true },
      { status: 'IN_PROGRESS', firstBackup: true },
    ]))).toBe('Incremental · 2 first backups');
    expect(runTag(r([{ status: 'COMPLETED', firstBackup: false }, { status: 'COMPLETED', firstBackup: true }])))
      .toBe('Incremental · 1 first backup');
  });
  it('ignores the user row of a user with workloads; a childless resource counts itself', () => {
    expect(runTag(r([{ status: 'COMPLETED', firstBackup: false }]))).toBe('Incremental');
    expect(runTag([{ type: 'SHAREPOINT_SITE', status: 'COMPLETED', firstBackup: true, children: [] }])).toBe('Full');
  });
  it('nothing to say without tagged rows', () => {
    expect(runTag(r([{ status: 'NOT_IN_RUN' }]))).toBeNull();
    expect(runTag([])).toBeNull();
  });
});

describe('countLabel', () => {
  const archive = { type: 'USER_ARCHIVE', itemCount: 0, itemCountTotal: 0 };
  it('Empty archive only on COMPLETED with nothing held', () => {
    expect(countLabel({ ...archive, status: 'COMPLETED' })).toBe('Empty, 0 items in the archive');
    for (const status of ['IN_PROGRESS', 'PENDING', 'PARTIAL', 'FAILED', 'SKIPPED']) {
      expect(countLabel({ ...archive, status })).toBe('0');
    }
  });
  it('incremental no-change archive is not Empty', () => {
    expect(countLabel({ ...archive, status: 'COMPLETED', itemCountTotal: 229 })).toBe('0');
  });
  it('chats: finding, then backed up so far, then unchanged', () => {
    const chats = { type: 'USER_CHATS', status: 'IN_PROGRESS', itemCount: 1234 };
    expect(countLabel({ ...chats, chatListDone: false })).toBe('Finding chats…');
    expect(countLabel({ ...chats, chatListDone: true })).toBe(`${(1234).toLocaleString()} backed up so far`);
    expect(countLabel(chats)).toBe((1234).toLocaleString());  // older backend: no marker, no claim
    expect(countLabel({ ...chats, status: 'COMPLETED', chatListDone: true })).toBe((1234).toLocaleString());
  });
  it('keeps license skip and missing counts', () => {
    expect(countLabel({ type: 'USER_MAIL', skippedNoLicense: true })).toBe('No license');
    expect(countLabel({ type: 'USER_MAIL' })).toBe('—');
  });
});

describe('bytesLabel', () => {
  it('+ prefix only on incremental rows', () => {
    expect(bytesLabel({ status: 'COMPLETED', firstBackup: false, bytesAdded: 5 }, fmt)).toBe('+5 B');
    expect(bytesLabel({ status: 'COMPLETED', firstBackup: true, bytesAdded: 5 }, fmt)).toBe('5 B');
    expect(bytesLabel({ status: 'COMPLETED', bytesAdded: 5 }, fmt)).toBe('5 B');
    expect(bytesLabel({ status: 'COMPLETED', firstBackup: false, bytesAdded: 0 }, fmt)).toBe('—');
  });
});

describe('no-change incrementals', () => {
  const done = { status: 'COMPLETED', firstBackup: false, itemCount: 0, bytesAdded: 0, itemCountTotal: 229 };
  it('a finished incremental with nothing new says No changes, not a bare 0 and dash', () => {
    expect(countLabel({ ...done, type: 'USER_MAIL' })).toBe('No changes');
    expect(bytesLabel({ ...done, type: 'USER_MAIL' }, String)).toBe('');
    expect(countLabel({ ...done, type: 'USER_ARCHIVE' })).toBe('No changes');
  });
  it('keeps real counts, Empty archives, first backups and running rows as they were', () => {
    expect(countLabel({ ...done, type: 'USER_MAIL', itemCount: 3, bytesAdded: 10 })).toBe('3');
    expect(countLabel({ ...done, type: 'USER_ARCHIVE', itemCountTotal: 0 })).toBe('Empty, 0 items in the archive');
    expect(countLabel({ ...done, type: 'USER_MAIL', firstBackup: true })).toBe('0');
    expect(countLabel({ ...done, type: 'USER_CHATS', status: 'IN_PROGRESS', chatListDone: true })).toBe('0 backed up so far');
    expect(countLabel({ ...done, type: 'USER_MAIL', status: 'PARTIAL' })).toBe('0');
  });
});

describe('partial breakdown labels', () => {
  it('sums archive item and folder gaps and incomplete chats', () => {
    expect(affectedLabel({
      archiveGaps: {
        items: [{ kind: 'identity_conflict', count: 214880, top_paths: [] }, { kind: 'no_receipt', count: 1, top_paths: [] }],
        folders: [{ kind: 'count_shortfall', status: null, count: 18, paths: [] }, { kind: 'x', status: '404', count: 6, paths: [] }],
      },
    })).toBe(`${(214881).toLocaleString()} items, 24 folders affected`);
    expect(affectedLabel({ chatGaps: { incompleteCount: 1, incomplete: [], incompleteTotal: 1, inaccessible: [],
      inaccessibleTotal: 0, exportFallback: [], exportFallbackTotal: 0 } })).toBe('1 chat affected');
    expect(affectedLabel({ status: 'PARTIAL' })).toBeNull();
  });

  it('names gap kinds and HTTP statuses', () => {
    expect(gapKindLabel('identity_conflict')).toBe('Identity conflict');
    expect(gapKindLabel('no_receipt')).toBe('Not stored');
    expect(gapKindLabel('folder_unreadable', '404')).toBe('HTTP 404');
  });

  it('totals skipped mail attachments by reason', () => {
    expect(attachmentsSkippedLabel({ message_gone: 3, attachment_list_empty: 1 }))
      .toBe('4 attachments skipped (Message gone 3, Attachment list empty 1)');
    expect(attachmentsSkippedLabel({})).toBeNull();
    expect(attachmentsSkippedLabel(undefined)).toBeNull();
  });
});
