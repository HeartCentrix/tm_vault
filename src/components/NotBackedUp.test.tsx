import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NotBackedUp, RunExclusions } from './NotBackedUp';
import { recordText } from '../utils/notBackedUp';
import { ResourceReason } from './ActivityRow';
import type { Exclusion } from '../utils/notBackedUp';
import type { BatchChildResource, ProviderError } from '../services/activity';

const group: Exclusion = { side: 'refused', text: 'Microsoft 365 reports this file as locked.', action: 'Unlock it.',
  answer: 'Microsoft answered HTTP 423 (notAllowed)', count: 1, unit: 'file', examples: ['Chat “A”: a.docx'], unnamed: 0 };
const render = (groups: Exclusion[], status = 'COMPLETED') => renderToStaticMarkup(<NotBackedUp groups={groups} status={status} />);

describe('NotBackedUp', () => {
  it('renders nothing when nothing was left out', () => {
    expect(render([])).toBe('');
  });

  it('shows side, count, reason, answer, action and example as text', () => {
    const html = render([group]);
    for (const words of ['Not backed up, and why', 'Microsoft refused', '1 file', group.text, 'HTTP 423 (notAllowed)',
      'What you can do', 'Unlock it.', 'Chat “A”: a.docx']) expect(html).toContain(words);
    expect(html).not.toContain('<button');
  });

  it('renders a few of a long list, and a button that says how many are left', () => {
    const examples = Array.from({ length: 5000 }, (_, i) => `file-${i}.docx`);
    const html = render([{ ...group, count: 5000, examples }]);
    expect(html.match(/file-\d+\.docx/g)).toHaveLength(3);
    expect(html).toContain('Show 50 more');
    expect(html).toContain(`3 of ${(5000).toLocaleString()} shown`);
    expect(render([{ ...group, examples: examples.slice(0, 12) }])).toContain('Show all 12');
  });

  it('shows how many items the left-out folders hold', () => {
    expect(render([{ ...group, unit: 'folder', count: 2, items: 3 }])).toContain('2 folders, 3 items');
  });

  it('says when the backup named only some of them', () => {
    expect(render([{ ...group, unnamed: 118 }])).toContain('118 more are counted but not named');
  });
});

describe('technical details', () => {
  // As shared/provider_error.describe() writes it.
  const record: ProviderError = {
    id: '2ee11c734e53', at: '2026-12-22T18:36:22+00:00', site: 'chat_attachment', status: 400, code: 'invalidRequest', message: 'Secret-looking sentence.',
    inner: [{ code: 'outer', date: '2026-12-22T10:00:00' }, { code: 'invalidUrl', message: 'deeper' }],
    headers: { 'request-id': '1111-aaaa', 'client-request-id': '2222-bbbb', 'x-ms-ags-diagnostic': 'DIAG' },
    request: { method: 'GET', host: 'graph', version: 'v1.0', route: '/shares/{id}/driveItem', stage: 'library_match' }, attempt: 2,
    error: { type: 'HTTPStatusError', frames: ['chat_capture.py:283 failure'] }, mask: ['message', 'stacktrace'],
  };
  const unclassified: Exclusion = { ...group, side: 'unknown', text: 'x', action: undefined, answer: undefined, records: [record] };

  it('are closed, and show status, code, inner errors, request ids, time, request and attempt', () => {
    const html = render([unclassified]);
    expect(html).toMatch(/<details[^>]*><summary>Technical details/);
    expect(html).not.toContain('<details open');
    for (const shown of ['HTTP 400', 'invalidRequest', 'outer → invalidUrl', '1111-aaaa', '2222-bbbb', new Date(record.at!).toLocaleString(),
      'GET /shares/{id}/driveItem', 'library_match', '2', '<button type="button"', 'Copy for support']) expect(html).toContain(shown);
  });

  it('keep code frames, other headers and Microsoft\'s free text out of sight; the copied text has the whole record', () => {
    const html = render([unclassified]);
    for (const hidden of ['chat_capture.py', 'DIAG', 'Secret-looking', 'deeper']) expect(html).not.toContain(hidden);
    expect(html).toContain('can contain names');
    expect(JSON.parse(recordText(record))).toEqual(record);
  });

  it('leave out what a record does not have', () => {
    const html = render([{ ...unclassified, records: [{ id: 'z', code: 'only' }] }]);
    expect(html).toContain('only');
    expect(html).not.toMatch(/undefined|null|HTTP|Request id|Attempt|Invalid Date|can contain names/);
  });

  it('are absent without a record', () => {
    expect(render([{ ...unclassified, records: [] }])).not.toContain('Technical details');
    expect(render([group])).not.toContain('Technical details');
  });
});

describe('links kept, not files', () => {
  const reason = (name: string, side: string, files: number) => ({ reason: name, side, httpStatus: 400, code: 'invalidRequest', host: null, files, chats: 1,
    examples: [{ chatId: 'c', name: 'A', count: files, files: [`${name}.aspx`] }] });
  const chats = (...reasons: ReturnType<typeof reason>[]): BatchChildResource => ({ resourceId: 'r', displayName: 'Chats', type: 'USER_CHATS', tier: 2, status: 'COMPLETED',
    attachmentLinks: [{ kind: 'link_kept', side: 'none', count: 9, paths: [], examples: [] }],
    chatSourceExclusions: { metadataOnlyItems: reasons.reduce((n, r) => n + r.files, 0), fileBytesCaptured: false, reasons, reasonsTotal: reasons.length } });
  const pages = reason('sharepoint_page', 'none', 4);
  const shown = (r: BatchChildResource) => renderToStaticMarkup(<ResourceReason resource={r} />);
  const run = (...rows: BatchChildResource[]) => renderToStaticMarkup(<RunExclusions resources={rows} />);

  it('alone they show nothing: not on the workload\'s row, not on top of the run', () => {
    expect(shown(chats(pages))).toBe('');
    expect(run(chats(pages), chats(pages))).toBe('');
  });

  it('beside something missing they are neither listed nor counted', () => {
    const mixed = chats(pages, reason('malware', 'microsoft', 2));
    for (const [html, total] of [[shown(mixed), 2], [run(mixed, mixed), 4]] as const) {
      expect(html).toContain(`Not backed up, and why: ${total} files<`);
      expect(html).not.toMatch(/sharepoint_page|link/i);
    }
  });

  it('a link without a proven cause stays', () => {
    expect(shown(chats(reason('sharepoint_page', 'unclassified', 1)))).toMatch(/Not backed up, and why: 1 file<.*Cause not classified/);
  });
});

describe('nothing to back up', () => {
  it('deleted files and the like have their own neutral heading', () => {
    const html = render([{ ...group, side: 'none', text: 'Microsoft 365 found no file at this link.', action: undefined, count: 2 }]);
    expect(html).toContain('Nothing to back up: 2 files');
    expect(html).not.toMatch(/Not backed up|exclusions|refused/);
  });
});

describe('a workload row', () => {
  const row: BatchChildResource = { resourceId: 'r', displayName: 'Chats', type: 'USER_CHATS', tier: 2, status: 'COMPLETED' };
  const excluded = { chatSourceExclusions: { metadataOnlyItems: 1, fileBytesCaptured: false as const, chatsTotal: 1, chats: [{
    chatId: 'c', name: 'A', examples: ['a.docx'], reasons: [{ reason: 'repeated_refusal', httpStatus: 423, code: 'notAllowed', host: 'sharepoint', count: 1 }] }] } };
  const html = (over: Partial<BatchChildResource>) => renderToStaticMarkup(<ResourceReason resource={{ ...row, ...over }} />);

  it('clean and COMPLETED: no section', () => {
    expect(html({})).toBe('');
  });

  it('COMPLETED with exclusions is finished; PARTIAL and FAILED are owed', () => {
    const done = html(excluded);
    expect(done).toContain('Completed with exclusions');
    expect(done).not.toMatch(/Partial|Failed|tries again/);
    const partial = html({ ...excluded, status: 'PARTIAL', reason: '1 chat incomplete' });
    expect(partial).toContain('1 chat incomplete');
    expect(partial).toContain('tries again');
    expect(partial).not.toContain('Completed with exclusions');
    expect(html({ ...excluded, status: 'FAILED', reason: 'stopped' })).toContain('did not finish');
  });

  it('keeps the note about chats read from the Teams export', () => {
    expect(html({ status: 'PARTIAL', reason: 'x', chatGaps: { incompleteCount: 0, incomplete: [], incompleteTotal: 0, inaccessible: [],
      inaccessibleTotal: 0, exportFallback: [{ chatId: 'c9', name: 'Old chat' }], exportFallbackTotal: 1 } })).toContain('Old chat');
  });
});

describe('a run of several users', () => {
  const user = (n: number, status: string, over: Partial<BatchChildResource> = {}): BatchChildResource => ({
    resourceId: `u${n}`, displayName: `User ${n}`, type: 'ENTRA_USER', tier: 1, status: 'COMPLETED', children: [
      { resourceId: `m${n}`, displayName: 'Mail', type: 'USER_MAIL', tier: 2, status, ...over }] });
  const left = { attachmentsSkipped: { attachment_list_empty: 1 } };
  const run = (...resources: BatchChildResource[]) => renderToStaticMarkup(<RunExclusions resources={resources} />);

  it('one row per cause over all users, worded by the run\'s own result', () => {
    const many = Array.from({ length: 5000 }, (_, i) => user(i, 'COMPLETED', left));
    const html = run(...many);
    expect(html).toContain(`Not backed up, and why: ${(5000).toLocaleString()} messages`);
    expect(html.match(/<li>User \d+/g)).toHaveLength(3);
    expect(html).toContain('Completed with exclusions');
    expect(run(user(1, 'COMPLETED', left), user(2, 'PARTIAL', { reason: 'x' }))).toContain('Partial: work is still owed');
  });

  it('absent for one user (its rows say it) and for a clean run', () => {
    expect(run(user(1, 'COMPLETED', left))).toBe('');
    expect(run(user(1, 'COMPLETED'), user(2, 'COMPLETED'))).toBe('');
  });
});
