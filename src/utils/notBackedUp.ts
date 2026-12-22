// What a backup did not store, and why, in plain words (Activity drilldown). Pure, for vitest.
// Says only what the backend's codes prove: a code this file does not know is shown raw, under "Cause not classified".
import type { BatchChildResource, ChatExclusionReason, FolderExclusion } from '../services/activity';
import { gapKindLabel, plural, TYPE_LABEL } from './activityLabels';

/** Whose side a cause is on, in display order: owed work first. */
export const SIDE_LABEL = {
  owed: 'Backup could not finish',
  unknown: 'Cause not classified',
  refused: 'Microsoft refused',
  absent: 'Microsoft did not return it',
  tenant: 'Tenant condition',
  elsewhere: 'Link, not a stored file',
  choice: 'Left out on purpose',
};
export type Side = keyof typeof SIDE_LABEL;

export interface Exclusion {
  side: Side;
  text: string;
  /** What an admin can do; absent when there is nothing. */
  action?: string;
  /** Microsoft's status and code, or the backend's own code. */
  answer?: string;
  count: number;
  unit: 'file' | 'folder' | 'message' | 'item' | 'chat' | 'backup';
  /** Folders: how many items Microsoft counts in them. */
  items?: number;
  examples: string[];
  /** Counted by the backend, but not in its list of names. */
  unnamed: number;
}

interface Cause { side: Side; text: string; action?: string }

const ASKED_AGAIN = 'Nothing is needed; every backup asks for them again.';
const LINK_KEPT = 'The link itself is kept in the message.';
const LOCKED_DRIVE = 'The file is in a OneDrive that Microsoft 365 has locked.';
const THEN_NEXT = 'The next backup then picks the file up.';   // these places are asked again on every run

const CAUSES: Record<string, Cause> = {
  // Chat files (backend: chat_catalogue_identity._EXCLUSION_REASONS)
  external_reference: { side: 'elsewhere', text: `The link leads to a web page or app, not to a file the backup can fetch. ${LINK_KEPT}` },
  external_tenant: { side: 'elsewhere', text: `The file is on another organization's site, which this tenant's backup app cannot read. ${LINK_KEPT}` },
  malware: { side: 'refused', text: 'Microsoft reported malware in the file and blocked the download.',
    action: 'Have a security admin check the file in Microsoft 365.' },
  not_found: { side: 'absent', text: 'Microsoft 365 found no file at this link. It was probably deleted or moved.' },
  app_content_denied: { side: 'refused', text: 'Microsoft 365 showed the backup app that the file exists, but denied the download.',
    action: 'An admin can check whether an access or download policy on the site blocks the backup app.' },
  not_listed: { side: 'absent', text: 'Microsoft 365 refused the link, and the file is not in the folder the link points to.' },
  no_reference_url: { side: 'absent', text: 'Microsoft lists the file without a link to it, so there was nothing to download.' },
  repeated_refusal: { side: 'refused', text: 'Microsoft refused the file the same way on every backup for at least two days.' },
  sharepoint_page: { side: 'elsewhere', text: `The link opens a SharePoint page, not a file. ${LINK_KEPT}` },
  sharepoint_list: { side: 'elsewhere', text: `The link opens a SharePoint list, not a file. ${LINK_KEPT}` },
  sharepoint_site: { side: 'elsewhere', text: `The link opens a SharePoint site, not a file. ${LINK_KEPT}` },
  loop_component: { side: 'tenant', text: 'This is a Loop component. The backup app has no access to the Loop workspace it is in.',
    action: `An admin can give the backup app access to Loop containers. ${THEN_NEXT}` },
  // reason, or reason_subReason
  onedrive_locked: { side: 'tenant', text: LOCKED_DRIVE, action: `An admin can unlock the OneDrive. ${THEN_NEXT}` },
  onedrive_owner_left: { side: 'tenant', text: LOCKED_DRIVE, action: `An admin can unlock the OneDrive. ${THEN_NEXT}` },
  onedrive_owner_left_deleted: { side: 'tenant', text: `${LOCKED_DRIVE} The owner's account is deleted.`,
    action: `An admin can restore the deleted account or unlock the OneDrive. ${THEN_NEXT}` },
  onedrive_owner_left_no_account: { side: 'tenant', text: `${LOCKED_DRIVE} No account with the owner's sign-in name exists any more.`,
    action: `An admin can unlock the OneDrive. ${THEN_NEXT}` },
  onedrive_owner_left_disabled: { side: 'tenant', text: `${LOCKED_DRIVE} The owner's account is disabled.`,
    action: `An admin can enable the account or unlock the OneDrive. ${THEN_NEXT}` },
  onedrive_owner_left_unlicensed: { side: 'tenant', text: `${LOCKED_DRIVE} The owner has no license that includes OneDrive.`,
    action: `An admin can assign the owner a license that includes OneDrive, or unlock the OneDrive. ${THEN_NEXT}` },
  site_locked: { side: 'tenant', text: 'The file is in a SharePoint site that Microsoft 365 has locked.',
    action: `An admin can unlock the site. ${THEN_NEXT}` },
  // Online Archive folders (archive_provider_gaps)
  archive_folder_gone: { side: 'absent', text: 'Microsoft lists the Online Archive folder, but answers that it does not exist when it is read.', action: ASKED_AGAIN },
  archive_count_gap: { side: 'absent', text: 'Microsoft counts more items in the Online Archive folder than it returns.', action: ASKED_AGAIN },
  archive_count_unverified: { side: 'absent', text: 'Microsoft counts more items in the Online Archive folder than it returns, and the count could not be checked again.', action: ASKED_AGAIN },
  // Mail folders (mail_source_exclusions)
  teams_compliance_copies: { side: 'choice', text: "Teams' own copies of chat messages. Chats are backed up as chats." },
  hidden_folder_refused: { side: 'refused', text: 'Microsoft does not let the backup read these hidden mail folders.', action: ASKED_AGAIN },
  // Mail attachments (mail_attachments_skipped)
  attachment_list: { side: 'absent', text: 'The messages were gone when their attachments were read. The message text is stored.', action: ASKED_AGAIN },
  source_gone: { side: 'absent', text: 'The messages were gone when their attachments were read. The message text is stored.', action: ASKED_AGAIN },
  attachment_list_empty: { side: 'absent', text: 'Microsoft says the messages have attachments, but lists none. The message text is stored.', action: ASKED_AGAIN },
  mime_refused: { side: 'refused', text: 'Microsoft refused the full copy of the messages, so pictures inside them are missing. The message text is stored.', action: ASKED_AGAIN },
  cid_not_in_mime: { side: 'absent', text: 'The messages show pictures that are not in the copy Microsoft returned. The message text is stored.', action: ASKED_AGAIN },
};

const known = (code: string): Cause | undefined => (Object.hasOwn(CAUSES, code) ? CAUSES[code] : undefined);

/** "mime_refused_403" → its cause and 403: some mail codes end in the HTTP status. */
function lookup(code: string): { cause?: Cause; status?: number } {
  const [, base, status] = /^(.*?)(?:_(\d{3}))?$/s.exec(code)!;
  return { cause: known(base), status: status ? Number(status) : undefined };
}

/** Microsoft's answer; `raw` adds the backend's code when the words do not come from it. */
function answerOf(status?: number | null, code?: string | null, raw?: string | false): string | undefined {
  const answer = status ? `HTTP ${status}${code ? ` (${code})` : ''}` : code;
  return [answer && `Microsoft answered ${answer}`, raw && `Code: ${raw}`].filter(Boolean).join('. ') || undefined;
}

type FileReason = Pick<ChatExclusionReason, 'reason' | 'subReason' | 'httpStatus' | 'code' | 'innerCode' | 'host' | 'text'>;

/** `perPlace`: the backend names locked OneDrives and sites itself, so a refusal without one is that file only. */
function fileCause(x: FileReason, perPlace: boolean): { cause: Cause; answer?: string } {
  const code = [x.reason, x.subReason].filter(Boolean).join('_');
  const locked = x.httpStatus === 423 || x.code === 'resourceLocked' || x.innerCode === 'resourceLocked';
  const plainRefusal = x.reason === 'repeated_refusal';
  let cause = plainRefusal && locked ? undefined : known(code);
  const raw = !cause && !plainRefusal && code;
  if (!cause && x.subReason) cause = known(x.reason ?? '');
  if (!cause && locked) {
    // Locked is Microsoft's answer, whatever the reason is called. Alone, it does not prove that the whole OneDrive is.
    const where = perPlace ? ''
      : x.host === 'sharepoint_my' ? " It is in a personal OneDrive; the whole OneDrive may be locked, for example after the owner's account or license was removed."
      : ' The site it is in may be locked.';
    cause = { side: 'refused', text: `Microsoft 365 reports the file as locked and refuses to hand it out.${where}`,
      action: (perPlace ? 'The owner or an admin can unlock the file. ' : "An admin can unlock the OneDrive or site, or restore the owner's account or license. ")
        + 'The file is asked for again the next time this chat is read, for example after a new message.' };
  }
  const inner = [x.code, x.innerCode].filter(Boolean).join(' / ');
  return { cause: cause ?? { side: 'unknown', text: x.text || code || 'No reason was recorded for the file.' },
    answer: answerOf(x.httpStatus, inner, (cause || x.text) && raw) };
}

/** "OneDrive of jane@…: 4 files in 2 chats, asked 7 times since 12/22/2026" */
function placeLine(x: ChatExclusionReason): string {
  const drive = x.host === 'sharepoint_my';
  const place = x.owner ? `${drive ? 'OneDrive of ' : ''}${x.owner}` : `${drive ? 'OneDrive ' : ''}${x.site}`;
  const asked = x.timesAsked && x.firstSeenAt ? `, asked ${plural(x.timesAsked, 'time')} since ${new Date(x.firstSeenAt).toLocaleDateString()}` : '';
  return `${place}: ${plural(x.files, 'file')} in ${plural(x.chats, 'chat')}${asked}`;
}

/** Same cause and answer = one row, however many chats or users it touches. */
function merge(all: Exclusion[]): Exclusion[] {
  const rows = new Map<string, Exclusion>();
  for (const e of all) {
    const key = [e.side, e.text, e.answer, e.unit].join('|');
    const seen = rows.get(key);
    if (!seen) { rows.set(key, { ...e, examples: [...e.examples] }); continue; }
    seen.count += e.count;
    seen.unnamed += e.unnamed;
    if (e.items) seen.items = (seen.items ?? 0) + e.items;
    for (const x of e.examples) seen.examples.push(x);
  }
  const order = Object.keys(SIDE_LABEL);
  return [...rows.values()].sort((a, b) => order.indexOf(a.side) - order.indexOf(b.side) || b.count - a.count);
}

/** What one resource's backup left out. `owner` (run view) puts the user in front of every example. */
export function exclusionsOf(r: BatchChildResource, owner?: string): Exclusion[] {
  const out: Exclusion[] = [];
  const add = (cause: Cause, count: number, unit: Exclusion['unit'], rest: Partial<Exclusion> = {}) => {
    const names = rest.examples ?? [];
    out.push({ unnamed: 0, ...cause, count, unit, ...rest,
      examples: owner ? (names.length ? names.map((x) => `${owner}, ${x}`) : [owner]) : names });
  };
  const chat = (c: { chatId: string; name?: string | null }) => `${owner ? 'chat' : 'Chat'} “${c.name || c.chatId}”`;
  const withReason = (c: { chatId: string; name?: string | null; reason?: string | null }) => chat(c) + (c.reason ? `: ${c.reason}` : '');

  const files = r.chatSourceExclusions;
  type PerChat = NonNullable<NonNullable<typeof files>['chats']>[number];
  const fileLine = (c: PerChat, count: number) => {
    const names = c.examples.join(', ');
    const more = count - c.examples.length;
    const what = !names ? plural(count, 'file')
      : c.reasons.length > 1 ? `${plural(count, 'file')}, among ${names}`   // names are per chat, not per reason
      : names + (more > 0 ? ` and ${more.toLocaleString()} more` : '');
    return `${chat(c)}: ${what}`;
  };
  const perChat = (files?.chats ?? []).flatMap((c) => c.reasons.map((x) => ({ c, x })));
  let explained = 0;
  if (files?.reasons) {
    const named = new Set<string>();
    for (const x of files.reasons) {
      explained += x.files;
      // The per-chat list has no sub-reason: name its files only when every entry of this reason has the same one.
      const certain = files.reasons.every((o) => o.reason !== x.reason || o.subReason === x.subReason);
      const key = JSON.stringify([x.reason, x.httpStatus, x.code, x.host]);
      const lines = certain && !named.has(key)
        ? perChat.filter((p) => JSON.stringify([p.x.reason, p.x.httpStatus, p.x.code, p.x.host]) === key).map((p) => fileLine(p.c, p.x.count)) : [];
      named.add(key);
      const { cause, answer } = fileCause(x, true);
      add(cause, x.files, 'file', { answer, examples: [...(x.site ? [placeLine(x)] : []), ...lines] });
    }
  } else {
    for (const { c, x } of perChat) {
      explained += x.count;
      const { cause, answer } = fileCause(x, false);
      add(cause, x.count, 'file', { answer, examples: [fileLine(c, x.count)] });
    }
  }
  const counted = (files?.metadataOnlyItems ?? 0) - explained;
  if (counted > 0) {
    add({ side: 'unknown', text: 'No reason is listed for these files: the backup lists at most 50 chats and causes, and older backups kept only a count.' },
      counted, 'file');
  }

  const folder = (f: FolderExclusion) => {
    const { cause } = lookup(f.kind);
    add(cause ?? { side: 'unknown', text: f.reason || f.kind }, f.folders, 'folder', {
      answer: answerOf(f.httpStatus, f.code, !cause && !!f.reason && f.kind),
      items: f.missing || undefined, examples: f.paths.map((p) => p || '(root)'), unnamed: Math.max(0, f.folders - f.paths.length) });
  };
  r.archiveProviderGaps?.forEach(folder);
  r.mailSourceExclusions?.forEach(folder);

  for (const [code, count] of Object.entries(r.attachmentsSkipped ?? {})) {
    const { cause, status } = lookup(code);
    if (count > 0) add(cause ?? { side: 'unknown', text: code }, count, 'message', { answer: cause && answerOf(status) });
  }

  for (const g of r.archiveGaps?.items ?? []) {
    add({ side: 'owed', text: `Online Archive: ${gapKindLabel(g.kind.split(':')[0])}` }, g.count, 'item',
      { answer: `Code: ${g.kind}`, examples: g.top_paths.map((p) => `${p.path || '(root)'} (${p.count.toLocaleString()})`) });
  }
  for (const g of r.archiveGaps?.folders ?? []) {
    add({ side: 'owed', text: g.status ? 'Online Archive: folder not read' : `Online Archive: ${gapKindLabel(g.kind)}` }, g.count, 'folder',
      { answer: g.status ? `Microsoft answered HTTP ${g.status}` : `Code: ${g.kind}`, examples: g.paths.map((p) => p || '(root)'),
        unnamed: Math.max(0, g.count - g.paths.length) });
  }

  const gaps = r.chatGaps;
  if (gaps) {
    // The backend's reason lists the open files' answers, e.g. "attachments unresolved: 2 (423 notAllowed ×2)".
    const isLocked = (c: { reason?: string | null }) => /\b423\b/.test(c.reason ?? '');
    const locked = gaps.incomplete.filter(isLocked);
    const other = gaps.incomplete.filter((c) => !isLocked(c));
    const rest = Math.max(gaps.incompleteCount, gaps.incompleteTotal) - locked.length;
    if (rest > 0) add({ side: 'owed', text: 'The chat was not read completely.' }, rest, 'chat', { examples: other.map(withReason), unnamed: rest - other.length });
    if (locked.length) {
      add({ side: 'owed', text: 'Microsoft 365 reports files in the chat as locked. The backup keeps asking; when the answer stays the same for about two days, the files are listed as refused by Microsoft.' },
        locked.length, 'chat', { examples: locked.map(withReason) });
    }
    if (gaps.inaccessibleTotal > 0) {
      add({ side: 'absent', text: 'Microsoft did not give the backup these chats.' }, gaps.inaccessibleTotal, 'chat',
        { examples: gaps.inaccessible.map(withReason), unnamed: gaps.inaccessibleTotal - gaps.inaccessible.length });
    }
  }

  // Run view only: a workload's own row already shows its license skip and its reason.
  if (owner) {
    const type = TYPE_LABEL[r.type] || r.type;
    if (r.skippedNoLicense) {
      add({ side: 'tenant', text: 'The user has no Microsoft 365 license for this workload.', action: 'Assign the license; backups then include it on their own.' },
        1, 'backup', { examples: [`${type}: no ${r.licenseHint || 'Microsoft 365'} license`] });
    }
    if ((r.status === 'PARTIAL' || r.status === 'FAILED') && !out.some((e) => e.side === 'owed')) {
      add({ side: 'owed', text: 'The backup did not complete. Each one has its own reason.' }, 1, 'backup',
        { examples: [`${type}: ${r.reason || r.status}`] });
    }
  }
  return merge(out);
}

/** The whole run: every user's and workload's exclusions, one row per cause. */
export function collectExclusions(resources: BatchChildResource[]): Exclusion[] {
  return merge(resources.flatMap((p) => [p, ...(p.children ?? [])].flatMap((r) => exclusionsOf(r, p.displayName || p.resourceId))));
}

const STATUS_LINE: Record<string, string> = {
  COMPLETED: 'Completed with exclusions: this backup is finished, and what is listed here is not in it.',
  PARTIAL: 'Partial: work is still owed, and the next backup tries again.',
  FAILED: 'Failed: this backup did not finish, and the next backup tries again.',
  IN_PROGRESS: 'Still running: this list can change.',
};
export const statusLine = (status?: string): string => STATUS_LINE[status ?? ''] ?? '';

/** "1,001 files, 1 folder": added up per unit, never across units. */
export function totalsLabel(groups: Exclusion[]): string {
  const sums = new Map<Exclusion['unit'], number>();
  for (const g of groups) sums.set(g.unit, (sums.get(g.unit) ?? 0) + g.count);
  return [...sums].map(([unit, count]) => plural(count, unit)).join(', ');
}
