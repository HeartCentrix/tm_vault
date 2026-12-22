import { describe, expect, it } from 'vitest';
import { collectExclusions, exclusionsOf, leftOut, statusLine, totalsLabel } from './notBackedUp';
import type { BatchChildResource, ChatExclusionReason, ProviderError } from '../services/activity';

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
    // A settled file is not asked for by every backup, and not because of a new message: no promise about the next one.
    expect(g.action).toContain("asked for again when its message is edited, at the chat's weekly check, and in a full backup you request");
    expect(g.action).not.toContain('new message');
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
    ['external_tenant', 'none', 'another organization'],
    ['malware', 'refused', 'malware'],
    ['app_content_denied', 'refused', 'denied the download'],
    ['loop_component', 'tenant', 'Loop component'],
    ['onedrive_locked', 'tenant', 'OneDrive that Microsoft 365 has locked'],
    ['site_locked', 'tenant', 'SharePoint site that Microsoft 365 has locked'],
    ['repeated_refusal', 'refused', 'at least two days'],
    ['not_found', 'none', 'no file at this link'],
    ['not_listed', 'none', 'not in the folder'],
    ['no_reference_url', 'absent', 'without a link'],
  ])('%s has plain words and a side', (reason, side, words) => {
    const [g] = exclusionsOf(chatFile(reason, 403, 'accessDenied'));
    expect(g.side).toBe(side);
    expect(g.text).toContain(words);
  });

  it('Loop: says what Microsoft requires, promises no later backup', () => {
    const [g] = exclusionsOf(chatFile('loop_component', 403, 'accessDenied'));
    expect(g.text).toContain('guest access');
    expect(`${g.text} ${g.action ?? ''}`).not.toMatch(/next backup|picks/i);
  });

  it('an unknown reason is shown raw with its status and code, and blames nobody', () => {
    expect(exclusionsOf(chatFile('brand_new_reason', 418, 'teapot'))).toMatchObject([
      { side: 'unknown', text: 'brand_new_reason', answer: 'Answer received: HTTP 418 (teapot)', count: 1 }]);
  });

  it('a file without any reason is still a row with words', () => {
    const [g] = exclusionsOf(chatFile(null));
    expect(g).toMatchObject({ side: 'unknown', count: 1 });
    expect(g.text).toContain('No reason');
  });

  it('files the backend only counts stay visible', () => {
    const r = chatFile('not_found', 404, 'itemNotFound');
    r.chatSourceExclusions!.metadataOnlyItems = 8;
    expect(exclusionsOf(r).map((g) => [g.side, g.count])).toEqual([['unknown', 7], ['none', 1]]);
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
    expect(text.none).toEqual(['Chat “c1”: 2 files, among a.docx, b.docx']);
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
    lastAskedAt: '2026-12-25T12:00:00+00:00', timesAsked: 7, text: 'Backend sentence',
    examples: [{ chatId: 'c1', name: 'Project chat', count: 1, files: ['plan.docx'] }] };
  const backup = (reasons: ChatExclusionReason[], total = reasons.reduce((n, r) => n + r.files, 0)) =>
    row({ chatSourceExclusions: { metadataOnlyItems: total, fileBytesCaptured: false, reasons, reasonsTotal: reasons.length } });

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

  it('two locked OneDrives with the same cause are one row; with different causes, each names its own files', () => {
    expect(exclusionsOf(backup([locked, { ...locked, site: SITE + '2', owner: 'joe@contoso.com', files: 1 }]))).toMatchObject([{ count: 5 }]);
    const mixed = exclusionsOf(backup([locked, { ...locked, subReason: 'unlicensed', files: 1, examples: [{ chatId: 'c2', name: null, count: 2, files: [] }] }]));
    expect(mixed.map((g) => g.examples[1])).toEqual(['Chat “Project chat”: plan.docx', 'Chat “c2”: 2 files']);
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
      { side: 'unknown', text: 'New sentence.', answer: 'Answer received: HTTP 418. Code: brand_new', count: 2 }]);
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

  it('Teams copies are nobody\'s fault', () => {
    expect(exclusionsOf(row({ mailSourceExclusions: [noted('teams_compliance_copies')] }))[0].side).toBe('none');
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
    expect(owed[3].answer).toBe('Answer received: HTTP 500');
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

  it('an unfinished workload that lists its unfinished part has no second, general row', () => {
    const folders = { archiveProviderGaps: [{ kind: 'count_reconciliation_pending', side: 'backup', reason: 'Asked again.', folders: 13, paths: ['/Inbox/2019'] }] };
    const archive = (over = {}) => row({ type: 'USER_ARCHIVE', status: 'PARTIAL', reason: '13 folders not finished', ...folders, ...over });
    for (const status of ['PARTIAL', 'FAILED']) {
      expect(collectExclusions([user(1, [archive({ status })])]).map((g) => [g.side, g.unit, g.count])).toEqual([['owed', 'folder', 13]]);
    }
    expect(exclusionsOf(archive({ providerErrors: [{ id: 'a' }] })).map((g) => g.unit)).toEqual(['folder']);
    // Another workload's part explains nothing here.
    expect(collectExclusions([user(1, [archive(), row({ type: 'USER_MAIL', status: 'FAILED', reason: 'worker stopped' })])])
      .map((g) => [g.unit, g.examples[0]])).toEqual([['folder', 'User 1, /Inbox/2019'], ['backup', 'User 1, Mail: worker stopped']]);
  });

  it('what is settled does not explain an unfinished workload: its own reason stays', () => {
    const settled = (reason: string, side: string) => row({ status: 'FAILED', reason: 'worker stopped', chatSourceExclusions: { metadataOnlyItems: 1, fileBytesCaptured: false,
      reasonsTotal: 1, reasons: [{ reason, side, httpStatus: 403, code: null, host: null, files: 1, chats: 1 }] } });
    for (const [reason, side] of [['malware', 'microsoft'], ['not_found', 'none'], ['sharepoint_page', 'none']]) {
      expect(collectExclusions([user(1, [settled(reason, side)])])[0]).toMatchObject({ side: 'owed', unit: 'backup', examples: ['User 1, Chats: worker stopped'] });
    }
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

describe('whose side: the backend decides, the own map only fills in for older builds', () => {
  const entry = (reason: string, side: string | undefined, text?: string): ChatExclusionReason =>
    ({ reason, side, text, httpStatus: 403, code: 'accessDenied', host: 'sharepoint', files: 1, chats: 1, examples: [] });
  const one = (e: ChatExclusionReason) => exclusionsOf(row({ chatSourceExclusions: { metadataOnlyItems: 1, fileBytesCaptured: false, reasons: [e], reasonsTotal: 1 } }))[0];

  it.each([['microsoft', 'refused'], ['tenant', 'tenant'], ['backup', 'owed'], ['unclassified', 'unknown']])('%s, for a reason this build has never seen', (side, label) => {
    expect(one(entry('brand_new', side, 'Backend sentence.'))).toMatchObject({ side: label, text: 'Backend sentence.' });
  });

  it('keeps the own words when both agree', () => {
    expect(one(entry('malware', 'microsoft', 'x')).text).toContain('blocked the download');
    expect(one(entry('no_reference_url', 'microsoft', 'x')).side).toBe('absent');   // "did not return it": still Microsoft's side
  });

  it.each(['backup', 'unclassified'])('%s never reads as Microsoft\'s or the tenant\'s cause, whatever the own map says', (side) => {
    for (const reason of ['malware', 'app_content_denied', 'onedrive_owner_left', 'not_found']) {
      const g = one(entry(reason, side));
      expect(['refused', 'absent', 'tenant']).not.toContain(g.side);
      expect(`${g.text} ${g.action ?? ''} ${g.answer}`).not.toMatch(/microsoft|admin|owner's/i);
    }
  });

  it('a side this build does not know is not classified, never somebody\'s fault', () => {
    expect(one(entry('malware', 'martians')).side).toBe('unknown');
  });

  it('holds for folder rows too', () => {
    const [g] = exclusionsOf(row({ archiveProviderGaps: [{ kind: 'archive_folder_gone', side: 'unclassified', reason: 'Not proven yet.', folders: 1, paths: [] }] }));
    expect(g).toMatchObject({ side: 'unknown', text: 'Not proven yet.' });
  });
});

describe('links that are not files', () => {
  const one = (reason: string, side?: string) => exclusionsOf(row({ chatSourceExclusions: { metadataOnlyItems: 1, fileBytesCaptured: false, reasonsTotal: 1, reasons: [
    { reason, side, text: 'Backend sentence.', httpStatus: 400, code: null, host: null, files: 1, chats: 1, examples: [] }] } }))[0];

  it.each(['external_reference', 'sharepoint_page', 'sharepoint_list', 'sharepoint_site'])('%s is not listed at all, on backups of any build', (reason) => {
    expect(one(reason, 'none')).toBeUndefined();
    expect(one(reason)).toBeUndefined();
    expect(exclusionsOf(chatFile(reason, 400, 'invalidRequest'))).toEqual([]);   // per chat only
  });

  it('only a proven one is hidden: without a proven cause, or on somebody\'s side, it stays', () => {
    expect(one('sharepoint_page', 'unclassified')).toMatchObject({ side: 'unknown', count: 1, text: 'Backend sentence.' });
    expect(one('sharepoint_page', 'martians').side).toBe('unknown');
    expect(one('sharepoint_page', 'microsoft').side).toBe('refused');
  });

  it('what else held nothing to back up stays listed, and is not missing', () => {
    expect(one('not_found', 'none').side).toBe('none');
    expect(one('brand_new', 'none')).toMatchObject({ side: 'none', text: 'Backend sentence.' });
    expect(leftOut([one('not_found', 'none')])).toEqual([]);
  });

  const links = (n: number) => ({ reason: 'sharepoint_page', httpStatus: 400, code: 'invalidRequest', host: 'sharepoint', files: n, chats: 1,
    examples: [{ chatId: 'c1', name: 'Project chat', count: n, files: ['Home.aspx'] }] });
  it('are in no count, and do not turn up as files without a reason', () => {
    const groups = exclusionsOf(row({ chatSourceExclusions: { metadataOnlyItems: 5, fileBytesCaptured: false, reasonsTotal: 2, reasons: [links(3),
      { reason: 'malware', httpStatus: 403, code: null, host: null, files: 2, chats: 1, examples: [] }] } }));
    expect(groups.map((g) => [g.side, g.count, g.unit])).toEqual([['refused', 2, 'file']]);
    expect(totalsLabel(groups)).toBe('2 files');
  });
});

describe('the other rows a backup records', () => {
  const noted = (kind: string, count: number, over = {}) => ({ kind, count, reason: 'Backend sentence.', httpStatus: null, code: null,
    missing: count, paths: [] as string[], examples: [] as string[], ...over });

  it('link attachments: kept links are not listed, the others say why', () => {
    const groups = exclusionsOf(row({ type: 'USER_MAIL', attachmentLinks: [noted('link_kept', 9, { missing: 0 }),
      noted('link_refused_403', 1, { httpStatus: 403, side: 'microsoft' })] }));
    expect(groups).toMatchObject([{ side: 'refused', count: 1, unit: 'attachment', text: 'Backend sentence.', answer: 'Microsoft answered HTTP 403' }]);
    expect(groups).toHaveLength(1);
  });

  it('group post attachments: names, how many more, and conversations still to read', () => {
    expect(exclusionsOf(row({ groupPostAttachments: [noted('group_attachment_refused_404', 61, { httpStatus: 404, side: 'microsoft', examples: ['a.pdf'] }),
      noted('group_attachments_left', 3, { side: 'backup' })] }))).toMatchObject([
      { side: 'owed', count: 3, unit: 'conversation', unnamed: 0 }, { side: 'refused', count: 61, unit: 'attachment', examples: ['a.pdf'], unnamed: 60 }]);
  });

  it('no mailbox', () => {
    const groups = exclusionsOf(row({ noMailbox: [noted('no_mailbox', 1, { reason: 'No Exchange Online mailbox', side: 'tenant', httpStatus: 404 })] }));
    expect(groups).toMatchObject([{ side: 'tenant', text: 'No Exchange Online mailbox' }]);
    expect(totalsLabel([{ ...groups[0], count: 2 }])).toBe('2 mailboxes');
  });

  it('archive items Microsoft answered with an error are listed once, by the row that says whose side', () => {
    const kind = 'export_item_error:ItemNotFound';
    const errors = { archiveItemErrors: [noted(kind, 7, { side: 'microsoft', code: 'ItemNotFound', innerCode: 'X', paths: ['Inbox'] })] };
    const expected = [{ side: 'refused', count: 7, unit: 'item', examples: ['Inbox'], answer: 'Microsoft answered ItemNotFound / X' }];
    expect(exclusionsOf(row(errors))).toMatchObject(expected);
    const both = exclusionsOf(row({ ...errors, status: 'PARTIAL', archiveGaps: { folders: [], items: [{ kind, count: 7, top_paths: [{ path: 'Inbox', count: 7 }] }] } }));
    expect(both).toMatchObject(expected);
    expect(both).toHaveLength(1);
  });

  it('chats of another organization, on a COMPLETED backup too', () => {
    const [g] = exclusionsOf(row({ chatGaps: { incompleteCount: 0, incomplete: [], incompleteTotal: 0, inaccessible: [], inaccessibleTotal: 0, exportFallback: [],
      exportFallbackTotal: 0, externalTenant: [{ chatId: 'x1', name: 'Vendor', reason: 'r' }], externalTenantTotal: 70 } }));
    expect(g).toMatchObject({ count: 70, unit: 'chat', unnamed: 69 });
    expect(g.text).toContain('another organization');
  });
});

describe('a chat not read completely, when the backend says whose side', () => {
  it.each([['microsoft', 'refused'], ['tenant', 'tenant'], ['backup', 'owed'], ['unclassified', 'unknown']])('%s: its sentence, the raw reason stays as detail', (side, label) => {
    const [g] = exclusionsOf(row({ status: 'PARTIAL', chatGaps: { incompleteCount: 1, incompleteTotal: 1, incomplete: [
      { chatId: 'c1', name: 'A', side, text: 'Backend sentence.', reason: 'attachments unresolved: 1 (423 notAllowed)' }], inaccessible: [], inaccessibleTotal: 0, exportFallback: [], exportFallbackTotal: 0 } }));
    expect(g).toMatchObject({ side: label, unit: 'chat', count: 1, text: 'Backend sentence.', examples: ['Chat “A”: attachments unresolved: 1 (423 notAllowed)'] });
  });
});

describe('sides on the parts of an unfinished backup', () => {
  const noted = (kind: string, count: number, side: string, over = {}) => ({ kind, side, count, reason: 'Backend sentence.', httpStatus: null, code: null,
    missing: count, paths: [] as string[], examples: [] as string[], ...over });

  it('archive gaps take the backend\'s side', () => {
    const archiveGaps = { items: [{ kind: 'source_changed', side: 'backup', count: 5, top_paths: [] }],
      folders: [{ kind: 'folder_unreadable', side: 'microsoft', status: '403', count: 1, paths: ['Inbox'] }] };
    expect(exclusionsOf(row({ status: 'PARTIAL', archiveGaps }))).toMatchObject([{ side: 'owed', count: 5 },
      { side: 'refused', count: 1, answer: 'Microsoft answered HTTP 403' }]);
    // The breakdown is the reason: no second "did not complete" row in the run view, whoever's side it is on.
    const user = { ...row({ displayName: 'User 1', type: 'ENTRA_USER' }), children: [row({ status: 'PARTIAL', reason: 'x', archiveGaps: { items: [], folders: archiveGaps.folders } })] };
    expect(collectExclusions([user])).toMatchObject([{ side: 'refused' }]);
  });

  it('mail folders not read are counted as folders', () => {
    expect(exclusionsOf(row({ status: 'PARTIAL', mailFolderGaps: [noted('mail_folder_not_read', 3, 'backup', { missing: null, paths: ['/Inbox'] })] })))
      .toMatchObject([{ side: 'owed', count: 3, unit: 'folder', examples: ['/Inbox'], unnamed: 2, text: 'Backend sentence.' }]);
  });

  it('skipped mail attachments are listed once, from the rows with sides', () => {
    const groups = exclusionsOf(row({ attachmentsSkipped: { mime_refused_403: 2 }, attachmentsSkippedReasons: [noted('mime_refused_403', 2, 'microsoft')] }));
    expect(groups).toMatchObject([{ side: 'refused', count: 2, unit: 'message', answer: 'Microsoft answered HTTP 403' }]);
    expect(groups).toHaveLength(1);
  });

  it('refused chats never read as Microsoft\'s when the backend says otherwise', () => {
    const gaps = (side: string) => row({ chatGaps: { incompleteCount: 0, incomplete: [], incompleteTotal: 0, exportFallback: [], exportFallbackTotal: 0,
      inaccessible: [{ chatId: 'c', name: 'A', reason: 'r', side }], inaccessibleTotal: 1 } });
    expect(exclusionsOf(gaps('microsoft'))[0].text).toContain('Microsoft');
    expect(exclusionsOf(gaps('unclassified'))[0]).toMatchObject({ side: 'unknown', text: 'The chat is not in this backup.' });
  });
});

describe('technical details: Microsoft\'s stored answers', () => {
  const record = (id: string, status: number, code: string, over = {}): ProviderError => ({ id, status, code, ...over });
  const bad = record('a', 400, 'invalidRequest', { resource: { chat: '19:other' } });
  const other = record('b', 400, 'badArgument');
  const providerErrors = [bad, other, record('c', 403, 'accessDenied')];
  const file = (side: string, over = {}): Partial<BatchChildResource> => ({ chatSourceExclusions: { metadataOnlyItems: 1, fileBytesCaptured: false, reasonsTotal: 1,
    reasons: [{ reason: 'x', side, text: 'T', httpStatus: 400, code: 'invalidRequest', host: null, files: 1, chats: 1, examples: [], ...over }] } });
  const ids = (r: Partial<BatchChildResource>) => exclusionsOf(row({ providerErrors, ...r })).map((g) => (g.records ?? []).map((e) => e.id));

  it('not classified: the answers of this backup with the same status and code, no others', () => {
    expect(ids(file('unclassified'))).toEqual([['a']]);
    expect(ids(file('unclassified', { httpStatus: 409, code: 'conflict' }))).toEqual([[]]);
    expect(ids(file('unclassified', { httpStatus: null, code: null }))).toEqual([[]]);   // nothing to match by: nothing claimed
  });

  it('a record attached to the item wins', () => {
    expect(ids(file('unclassified', { providerError: other }))).toEqual([['b']]);
    expect(ids(file('backup', { providerError: other }))).toEqual([['b']]);
  });

  it('backup: only an attached record; Microsoft, tenant and none: never, not even an attached one', () => {
    expect(ids(file('backup'))).toEqual([[]]);
    for (const side of ['microsoft', 'tenant', 'none']) expect(ids(file(side, { providerError: bad }))).toEqual([[]]);
  });

  it('an unfinished chat is matched by its own id or by the answers in its reason', () => {
    const chat = (chatId: string, reason: string) => ({ chatGaps: { incompleteCount: 1, incompleteTotal: 1, inaccessible: [], inaccessibleTotal: 0, exportFallback: [],
      exportFallbackTotal: 0, incomplete: [{ chatId, reason, side: 'unclassified', text: 'T' }] } });
    expect(ids(chat('19:other', 'validation gaps: 1'))).toEqual([['a']]);
    expect(ids(chat('19:x', 'attachments unresolved: 9 (400 invalidRequest ×8, 400 badArgument)'))).toEqual([['a', 'b']]);
    expect(ids(chat('19:x', 'validation gaps: 1'))).toEqual([[]]);
  });

  it('folder rows and archive gaps too', () => {
    expect(ids({ mailFolderGaps: [{ kind: 'k', side: 'backup', reason: 'R', count: 1, paths: [], examples: [], providerError: other }] })).toEqual([['b']]);
    expect(ids({ status: 'PARTIAL', archiveGaps: { items: [], folders: [{ kind: 'k', side: 'unclassified', status: '400', count: 1, paths: [] }] } })).toEqual([['a', 'b']]);
  });

  it('a backup that failed as a whole owns all its records, on its own row as well', () => {
    const failed = { status: 'FAILED', reason: 'stopped' };
    expect(ids(failed)).toEqual([['a', 'b', 'c']]);
    expect(exclusionsOf(row(failed))).toEqual([]);   // no record: the row's reason line already says it
  });

  it('the same answer from many users is listed once', () => {
    const user = (n: number) => ({ ...row({ resourceId: `u${n}`, displayName: `User ${n}`, type: 'ENTRA_USER' }), children: [row({ providerErrors, ...file('unclassified') })] });
    const [g] = collectExclusions([user(1), user(2)]);
    expect(g.count).toBe(2);
    expect(g.records!.map((e) => e.id)).toEqual(['a']);
  });
});
