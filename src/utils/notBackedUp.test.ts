import { describe, expect, it } from 'vitest';
import { collectExclusions, exclusionsOf, statusLine, totalsLabel } from './notBackedUp';
import type { BatchChildResource, ChatExclusionReason } from '../services/activity';

const row = (over: Partial<BatchChildResource>): BatchChildResource =>
  ({ resourceId: 'r1', displayName: 'Chats', type: 'USER_CHATS', tier: 2, status: 'COMPLETED', ...over });

/** One chat with one refused file, as the Activity API sends it. */
const chatFile = (reason: string | null, httpStatus: number | null = null, code: string | null = null,
  host: string | null = 'sharepoint', example = 'plan.docx') => row({
  chatSourceExclusions: { metadataOnlyItems: 1, fileBytesCaptured: false, chatsTotal: 1,
    chats: [{ chatId: 'c1', name: 'Project chat', reasons: [{ reason, httpStatus, code, host, count: 1 }], examples: [example] }] },
});

describe('chat files', () => {
  it('423: says the file is locked, whose side, Microsoft\'s answer, the file and what to do', () => {
    const [g, ...rest] = exclusionsOf(chatFile('repeated_refusal', 423, 'notAllowed', 'sharepoint_my'));
    expect(rest).toEqual([]);
    expect(g).toMatchObject({ side: 'refused', count: 1, unit: 'file',
      answer: 'Microsoft answered HTTP 423 (notAllowed)', examples: ['Chat “Project chat”: plan.docx'] });
    expect(g.text).toContain('locked');
    expect(g.text).toContain('personal OneDrive');
    expect(g.action).toContain('unlock');
    // A settled file is asked for again only when its chat is read again: no promise about the next backup.
    expect(g.action).toContain('next time this chat is read');
    expect(g.action).not.toMatch(/next backup/i);
  });

  it('locked is known by Microsoft\'s answer, whatever the reason code is called', () => {
    for (const g of [exclusionsOf(chatFile('some_new_lock_reason', 423, 'notAllowed')),
      exclusionsOf(chatFile('repeated_refusal', null, 'resourceLocked'))].flat()) {
      expect(g.side).toBe('refused');
      expect(g.text).toContain('locked');
      expect(g.text).not.toContain('personal OneDrive');   // the host does not say so
    }
  });

  it.each([
    ['external_reference', 'elsewhere', 'web page'],
    ['external_tenant', 'elsewhere', 'another organization'],
    ['sharepoint_page', 'elsewhere', 'SharePoint page'],
    ['sharepoint_list', 'elsewhere', 'SharePoint list'],
    ['sharepoint_site', 'elsewhere', 'SharePoint site'],
    ['malware', 'refused', 'malware'],
    ['app_content_denied', 'refused', 'denied the download'],
    ['loop_component', 'tenant', 'Loop component'],
    ['onedrive_locked', 'tenant', 'OneDrive that Microsoft 365 has locked'],
    ['site_locked', 'tenant', 'SharePoint site that Microsoft 365 has locked'],
    ['repeated_refusal', 'refused', 'at least two days'],
    ['not_found', 'absent', 'no file at this link'],
    ['not_listed', 'absent', 'not in the folder'],
    ['no_reference_url', 'absent', 'without a link'],
  ])('%s has plain words and a side', (reason, side, words) => {
    const [g] = exclusionsOf(chatFile(reason, 403, 'accessDenied'));
    expect(g.side).toBe(side);
    expect(g.text).toContain(words);
  });

  it('an unknown reason is shown raw with its status and code, and blames nobody', () => {
    expect(exclusionsOf(chatFile('brand_new_reason', 418, 'teapot'))).toMatchObject([
      { side: 'unknown', text: 'brand_new_reason', answer: 'Microsoft answered HTTP 418 (teapot)', count: 1 }]);
  });

  it('a file without any reason is still a row with words', () => {
    const [g] = exclusionsOf(chatFile(null));
    expect(g).toMatchObject({ side: 'unknown', count: 1 });
    expect(g.text).toContain('No reason');
  });

  it('files the backend only counts stay visible', () => {
    const r = chatFile('not_found', 404, 'itemNotFound');
    r.chatSourceExclusions!.metadataOnlyItems = 8;
    expect(exclusionsOf(r).map((g) => [g.side, g.count])).toEqual([['unknown', 7], ['absent', 1]]);
    expect(exclusionsOf(row({ chatSourceExclusions: { metadataOnlyItems: 4, fileBytesCaptured: false } })))
      .toMatchObject([{ side: 'unknown', count: 4, unit: 'file' }]);
  });

  it('does not pin file names on a reason when the chat has several', () => {
    const r = chatFile('not_found', 404);
    Object.assign(r.chatSourceExclusions!, { metadataOnlyItems: 3 });
    Object.assign(r.chatSourceExclusions!.chats![0], { name: null, examples: ['a.docx', 'b.docx'], reasons: [
      { reason: 'not_found', httpStatus: 404, code: null, host: null, count: 2 },
      { reason: 'malware', httpStatus: 403, code: null, host: null, count: 1 }] });
    const text = Object.fromEntries(exclusionsOf(r).map((g) => [g.side, g.examples]));
    expect(text.absent).toEqual(['Chat “c1”: 2 files, among a.docx, b.docx']);
    expect(text.refused).toEqual(['Chat “c1”: 1 file, among a.docx, b.docx']);
  });

  it('says how many files of a chat are not named', () => {
    const r = chatFile('not_found', 404);
    r.chatSourceExclusions!.metadataOnlyItems = r.chatSourceExclusions!.chats![0].reasons[0].count = 6;
    expect(exclusionsOf(r)[0].examples).toEqual(['Chat “Project chat”: plan.docx and 5 more']);
  });
});

describe('one entry per cause for the whole backup (chatSourceExclusions.reasons)', () => {
  const SITE = 'https://contoso-my.sharepoint.com/personal/jane';
  const locked = { reason: 'onedrive_owner_left', subReason: 'deleted', httpStatus: 423, code: 'notAllowed', innerCode: 'resourceLocked',
    host: 'sharepoint_my', site: SITE, owner: 'jane@contoso.com', files: 4, chats: 2, firstSeenAt: '2026-12-22T12:00:00+00:00',
    lastAskedAt: '2026-12-25T12:00:00+00:00', timesAsked: 7, text: 'Backend sentence' };
  const chats = [{ chatId: 'c1', name: 'Project chat', examples: ['plan.docx'],
    reasons: [{ reason: 'onedrive_owner_left', httpStatus: 423, code: 'notAllowed', host: 'sharepoint_my', count: 1 }] }];
  const backup = (reasons: ChatExclusionReason[], total = reasons.reduce((n, r) => n + r.files, 0)) =>
    row({ chatSourceExclusions: { metadataOnlyItems: total, fileBytesCaptured: false, reasons, reasonsTotal: reasons.length, chats, chatsTotal: 1 } });

  it('locked OneDrive: whose it is, why, since when, and that the next backup picks it up', () => {
    const groups = exclusionsOf(backup([locked]));
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ side: 'tenant', count: 4, unit: 'file',
      answer: 'Microsoft answered HTTP 423 (notAllowed / resourceLocked)',
      examples: [`OneDrive of jane@contoso.com: 4 files in 2 chats, asked 7 times since ${new Date(locked.firstSeenAt).toLocaleDateString()}`,
        'Chat “Project chat”: plan.docx'] });
    expect(groups[0].text).toContain('deleted');
    expect(groups[0].action).toMatch(/restore the deleted account.*next backup/);
  });

  it.each([['no_account', 'No account'], ['disabled', 'disabled'], ['unlicensed', 'no license']])('owner %s', (subReason, words) => {
    const [g] = exclusionsOf(backup([{ ...locked, subReason, owner: undefined }]));
    expect(g.text).toContain(words);
    expect(g.examples[0]).toContain(`OneDrive ${SITE}: 4 files`);
  });

  it('a new sub-reason still says locked, with its raw code', () => {
    const [g] = exclusionsOf(backup([{ ...locked, subReason: 'archived' }]));
    expect(g.text).toContain('locked');
    expect(g.answer).toContain('Code: onedrive_owner_left_archived');
  });

  it('two locked OneDrives with the same cause are one row; with different causes, no file is pinned on either', () => {
    expect(exclusionsOf(backup([locked, { ...locked, site: SITE + '2', owner: 'joe@contoso.com', files: 1 }]))).toMatchObject([{ count: 5 }]);
    const mixed = exclusionsOf(backup([locked, { ...locked, subReason: 'unlicensed', files: 1 }]));
    expect(mixed).toHaveLength(2);
    expect(mixed.flatMap((g) => g.examples).join()).not.toContain('plan.docx');
  });

  it('one refused file in an open OneDrive: only that file is locked', () => {
    const [g] = exclusionsOf(backup([{ reason: 'repeated_refusal', httpStatus: 423, code: 'notAllowed', host: 'sharepoint_my', files: 1, chats: 1, text: 'x' }]));
    expect(g).toMatchObject({ side: 'refused' });
    expect(g.text).toContain('locked');
    expect(g.text).not.toContain('whole OneDrive');
  });

  it('an unknown reason shows the backend\'s sentence and its raw code; what is not listed is still counted', () => {
    expect(exclusionsOf(backup([{ reason: 'brand_new', httpStatus: 418, code: null, host: null, files: 2, chats: 1, text: 'New sentence.' }], 9))).toMatchObject([
      { side: 'unknown', count: 7 },
      { side: 'unknown', text: 'New sentence.', answer: 'Microsoft answered HTTP 418. Code: brand_new', count: 2 }]);
  });
});

describe('mail and archive', () => {
  const noted = (kind: string, over = {}) => ({ kind, reason: 'Backend sentence', folders: 2, httpStatus: null, code: null,
    missing: 3, paths: ['/A', ''], ...over });

  it.each([
    ['archive_folder_gone', 'absent', 'does not exist'],
    ['archive_count_gap', 'absent', 'counts more items'],
    ['archive_count_unverified', 'absent', 'could not be checked again'],
  ])('archive %s', (kind, side, words) => {
    const [g] = exclusionsOf(row({ type: 'USER_ARCHIVE', archiveProviderGaps: [noted(kind)] }));
    expect(g).toMatchObject({ side, count: 2, unit: 'folder', items: 3, examples: ['/A', '(root)'], unnamed: 0 });
    expect(g.text).toContain(words);
    expect(g.text).toContain('Online Archive');
  });

  it('hidden mail folder refused: the status in the kind does not make it unknown', () => {
    const [g] = exclusionsOf(row({ mailSourceExclusions: [noted('hidden_folder_refused_403', { httpStatus: 403, code: 'ErrorAccessDenied' })] }));
    expect(g).toMatchObject({ side: 'refused', answer: 'Microsoft answered HTTP 403 (ErrorAccessDenied)' });
    expect(g.text).toContain('hidden mail folders');
  });

  it('Teams copies are left out on purpose, not refused', () => {
    expect(exclusionsOf(row({ mailSourceExclusions: [noted('teams_compliance_copies')] }))[0].side).toBe('choice');
  });

  it('an unknown folder kind keeps the backend\'s sentence and its raw code', () => {
    expect(exclusionsOf(row({ archiveProviderGaps: [noted('new_kind_500x')] })))
      .toMatchObject([{ side: 'unknown', text: 'Backend sentence', answer: 'Code: new_kind_500x' }]);
  });

  it('mail attachments are counted per message, with the status from the code', () => {
    const groups = exclusionsOf(row({ attachmentsSkipped: { attachment_list_404: 3, mime_refused_403: 1, cid_not_in_mime: 2,
      source_gone_404: 1, attachment_list_empty: 1, odd_new_one: 5, zero: 0 } }));
    expect(groups.every((g) => g.unit === 'message')).toBe(true);
    expect(groups.find((g) => g.side === 'refused')).toMatchObject({ count: 1, answer: 'Microsoft answered HTTP 403' });
    expect(groups.find((g) => g.side === 'unknown')).toMatchObject({ count: 5, text: 'odd_new_one' });
    // Same words for the two "message is gone" codes: one row.
    expect(groups.find((g) => g.text.includes('were gone'))!.count).toBe(4);
    expect(groups).toHaveLength(5);
  });
});

describe('work still owed (PARTIAL / FAILED)', () => {
  it('archive gaps and incomplete chats are the backup\'s, not Microsoft\'s', () => {
    const groups = exclusionsOf(row({ status: 'PARTIAL',
      archiveGaps: {
        items: [{ kind: 'source_changed', count: 1200, top_paths: [{ path: 'Inbox', count: 1000 }] },
          { kind: 'export_item_error:ErrorServerBusy', count: 2, top_paths: [] }],
        folders: [{ kind: 'folder_unreadable', status: '500', count: 1, paths: [''] }] },
      chatGaps: { incompleteCount: 120, incompleteTotal: 120, incomplete: [
        { chatId: 'c1', name: 'A', reason: 'attachments unresolved: 2 (423 notAllowed ×2)' }, { chatId: 'c2', reason: null }],
      inaccessible: [{ chatId: 'c3', name: 'B', reason: 'Microsoft refused access (HTTP 403)' }], inaccessibleTotal: 1,
      exportFallback: [], exportFallbackTotal: 0 } }));
    const owed = groups.filter((g) => g.side === 'owed');
    expect(owed.map((g) => [g.unit, g.count])).toEqual([['item', 1200], ['chat', 119], ['item', 2], ['folder', 1], ['chat', 1]]);
    expect(owed[0].examples).toEqual([`Inbox (${(1000).toLocaleString()})`]);
    expect(owed[1]).toMatchObject({ examples: ['Chat “c2”'], unnamed: 118 });
    expect(owed[2].answer).toBe('Code: export_item_error:ErrorServerBusy');
    expect(owed[3].answer).toBe('Microsoft answered HTTP 500');
    // The first two days of a locked file: not settled yet, but the customer can already read "locked".
    expect(owed[4].text).toContain('locked');
    expect(owed[4].examples).toEqual(['Chat “A”: attachments unresolved: 2 (423 notAllowed ×2)']);
    expect(groups.find((g) => g.side === 'absent')).toMatchObject({ unit: 'chat', count: 1,
      examples: ['Chat “B”: Microsoft refused access (HTTP 403)'] });
  });
});

describe('a whole run', () => {
  const user = (n: number, kids: BatchChildResource[]) =>
    ({ ...row({ resourceId: `u${n}`, displayName: `User ${n}`, type: 'ENTRA_USER' }), children: kids });

  it('adds the same reason up over users and names the user of each example', () => {
    const groups = collectExclusions([user(1, [chatFile('repeated_refusal', 423, 'notAllowed')]),
      user(2, [chatFile('repeated_refusal', 423, 'notAllowed', 'sharepoint', 'b.xlsx')])]);
    expect(groups).toMatchObject([{ count: 2, examples: ['User 1, chat “Project chat”: plan.docx', 'User 2, chat “Project chat”: b.xlsx'] }]);
  });

  it('lists workloads without a license as a tenant setting, and unfinished ones with their own reason', () => {
    const groups = collectExclusions([user(1, [
      row({ type: 'USER_ONEDRIVE', status: 'SKIPPED_NO_LICENSE', skippedNoLicense: true, licenseHint: 'SharePoint' }),
      row({ type: 'USER_MAIL', status: 'FAILED', reason: 'worker stopped' })])]);
    expect(groups).toMatchObject([
      { side: 'owed', unit: 'backup', count: 1, examples: ['User 1, Mail: worker stopped'] },
      { side: 'tenant', unit: 'backup', count: 1, examples: ['User 1, OneDrive: no SharePoint license'] }]);
  });

  it('is empty when nothing was left out', () => {
    expect(collectExclusions([user(1, [row({}), row({ status: 'NOT_IN_RUN' })])])).toEqual([]);
    expect(exclusionsOf(row({}))).toEqual([]);
  });
});

describe('wording', () => {
  it('COMPLETED, PARTIAL and FAILED read differently', () => {
    expect(statusLine('COMPLETED')).toContain('finished');
    expect(statusLine('COMPLETED')).not.toContain('tries again');
    expect(statusLine('PARTIAL')).toMatch(/^Partial.*owed.*next backup tries again/);
    expect(statusLine('FAILED')).toMatch(/^Failed.*did not finish/);
    expect(statusLine('IN_PROGRESS')).toMatch(/^Still running/);
  });

  it('adds counts per unit, never across units', () => {
    const g = (unit: 'file' | 'folder', count: number) => ({ side: 'refused' as const, text: '', unit, count, examples: [], unnamed: 0 });
    expect(totalsLabel([g('file', 1000), g('folder', 1), g('file', 1)])).toBe(`${(1001).toLocaleString()} files, 1 folder`);
  });
});
