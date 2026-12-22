// What a backup did not store, and why, in plain words (Activity drilldown). Pure, for vitest.
// Says only what the backend's codes prove: a code this file does not know is shown raw, under "Cause not classified".
import type { ActivityItem, BatchChildResource, ChatExclusionReason, ChatGap, FolderExclusion, NotedExclusion, ProviderError } from '../services/activity';
import { gapKindLabel, plural, TYPE_LABEL } from './activityLabels';

/** Whose side a cause is on, in display order: owed work first. */
export const SIDE_LABEL = {
  owed: 'Backup could not finish',
  unknown: 'Cause not classified',
  refused: 'Microsoft refused',
  absent: 'Microsoft did not return it',
  tenant: 'Tenant condition',
  none: 'Nothing to back up',
};
export type Side = keyof typeof SIDE_LABEL;
/** link: a link that was kept as a link. It is not a file and nothing is missing, so it is never shown (see `add`). */
type CauseSide = Side | 'link';

/** The label for each side the backend can name (first), and the own labels that say the same side in other words. */
const LABELS_OF: Record<string, CauseSide[]> = {
  microsoft: ['refused', 'absent'],
  tenant: ['tenant'],
  backup: ['owed'],
  unclassified: ['unknown'],
  none: ['none', 'link'],
};

export interface Exclusion {
  side: Side;
  text: string;
  /** What an admin can do; absent when there is nothing. */
  action?: string;
  /** Microsoft's status and code, or the backend's own code. */
  answer?: string;
  count: number;
  unit: 'file' | 'folder' | 'message' | 'item' | 'chat' | 'backup' | 'attachment' | 'conversation' | 'mailbox';
  /** Folders: how many items Microsoft counts in them. */
  items?: number;
  examples: string[];
  /** Counted by the backend, but not in its list of names. */
  unnamed: number;
  /** Microsoft's full answers behind it; only where no cause is proven or the backup could not finish. */
  records?: ProviderError[];
}

interface Cause { side: CauseSide; text: string; action?: string }

const ASKED_AGAIN = 'Nothing is needed; every backup asks for them again.';
const KEPT_LINK: Cause = { side: 'link', text: '' };
const LOCKED_DRIVE = 'The file is in a OneDrive that Microsoft 365 has locked.';
const THEN_NEXT = 'The next backup then picks the file up.';   // these places are asked again on every run

const NOT_IN_IT = 'The chat is not in this backup.';
const NOT_READ: Cause = { side: 'owed', text: 'The chat was not read completely.' };

const CAUSES: Record<string, Cause> = {
  // Chat files (backend: chat_catalogue_identity._EXCLUSION_REASONS)
  external_reference: KEPT_LINK,
  external_tenant: { side: 'none', text: "The file is on another organization's site, which this tenant's backup app cannot read. The link itself is kept in the message." },
  malware: { side: 'refused', text: 'Microsoft reported malware in the file and blocked the download.',
    action: 'Have a security admin check the file in Microsoft 365.' },
  not_found: { side: 'none', text: 'Microsoft 365 found no file at this link. It was probably deleted or moved.' },
  app_content_denied: { side: 'refused', text: 'Microsoft 365 showed the backup app that the file exists, but denied the download.',
    action: 'An admin can check whether an access or download policy on the site blocks the backup app.' },
  not_listed: { side: 'none', text: 'Microsoft 365 refused the link, and the file is not in the folder the link points to.' },
  no_reference_url: { side: 'absent', text: 'Microsoft lists the file without a link to it, so there was nothing to download.' },
  repeated_refusal: { side: 'refused', text: 'Microsoft refused the file the same way on every backup for at least two days.' },
  sharepoint_page: KEPT_LINK,
  sharepoint_list: KEPT_LINK,
  sharepoint_site: KEPT_LINK,
  // No advice: reading Loop after a grant is not built (tm-page-links contract).
  loop_component: { side: 'tenant', text: 'This is a Loop component, stored in a Loop workspace. Microsoft lets no app read it until a tenant administrator grants the app guest access to Loop containers.' },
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
  link_kept: KEPT_LINK,
  // Online Archive folders (archive_provider_gaps)
  archive_folder_gone: { side: 'absent', text: 'Microsoft lists the Online Archive folder, but answers that it does not exist when it is read.', action: ASKED_AGAIN },
  archive_count_gap: { side: 'absent', text: 'Microsoft counts more items in the Online Archive folder than it returns.', action: ASKED_AGAIN },
  archive_count_unverified: { side: 'absent', text: 'Microsoft counts more items in the Online Archive folder than it returns, and the count could not be checked again.', action: ASKED_AGAIN },
  // Mail folders (mail_source_exclusions)
  teams_compliance_copies: { side: 'none', text: "Teams' own copies of chat messages. Chats are backed up as chats." },
  hidden_folder_refused: { side: 'refused', text: 'Microsoft does not let the backup read these hidden mail folders.', action: ASKED_AGAIN },
  // Mail attachments (mail_attachments_skipped)
  attachment_list: { side: 'none', text: 'The messages were gone when their attachments were read. The message text is stored.', action: ASKED_AGAIN },
  source_gone: { side: 'none', text: 'The messages were gone when their attachments were read. The message text is stored.', action: ASKED_AGAIN },
  attachment_list_empty: { side: 'absent', text: 'Microsoft says the messages have attachments, but lists none. The message text is stored.', action: ASKED_AGAIN },
  mime_refused: { side: 'refused', text: 'Microsoft refused the full copy of the messages, so pictures inside them are missing. The message text is stored.', action: ASKED_AGAIN },
  cid_not_in_mime: { side: 'none', text: 'The messages show pictures that are not in the copy Microsoft returned. The message text is stored.', action: ASKED_AGAIN },
};

const labelsOf = (side: string): CauseSide[] => (Object.hasOwn(LABELS_OF, side) ? LABELS_OF[side] : LABELS_OF.unclassified);
/** For own words that blame nobody: the backend's side, else the own one. */
const sideOr = (side: string | undefined, own: Side): CauseSide => (side ? labelsOf(side)[0] : own);

/** The backend's side decides. The own words stay only where they are on that side; else its sentence, else the raw code. */
function sided(own: Cause | undefined, side: string | undefined, sentence: string | null | undefined, code: string): Cause {
  const text = sentence || code || 'No reason was recorded.';
  if (!side) return own ?? { side: 'unknown', text };
  const labels = labelsOf(side);
  return own && labels.includes(own.side) ? own : { side: labels[0], text };
}

const known = (code: string): Cause | undefined => (Object.hasOwn(CAUSES, code) ? CAUSES[code] : undefined);

/** "mime_refused_403" → its cause and 403: some mail codes end in the HTTP status. */
function lookup(code: string): { cause?: Cause; status?: number } {
  const [, base, status] = /^(.*?)(?:_(\d{3}))?$/s.exec(code)!;
  return { cause: known(base), status: status ? Number(status) : undefined };
}

/** Microsoft's answer; `raw` adds the backend's code when the words do not come from it. */
function answerOf(side: CauseSide, status?: number | null, code?: string | null, raw?: string | false): string | undefined {
  const answer = status ? `HTTP ${status}${code ? ` (${code})` : ''}` : code;
  // Who answered is not who is to blame: Microsoft is not named where the cause is the backup's or not proven.
  return [answer && `${side === 'owed' || side === 'unknown' ? 'Answer received:' : 'Microsoft answered'} ${answer}`, raw && `Code: ${raw}`].filter(Boolean).join('. ') || undefined;
}

type FileReason = Pick<ChatExclusionReason, 'reason' | 'subReason' | 'httpStatus' | 'code' | 'innerCode' | 'host' | 'text' | 'side'>;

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
        + "The file is asked for again when its message is edited, at the chat's weekly check, and in a full backup you request." };
  }
  const inner = [x.code, x.innerCode].filter(Boolean).join(' / ');
  const shown = sided(cause, x.side, x.text, code);
  return { cause: shown, answer: answerOf(shown.side, x.httpStatus, inner, shown.text !== code && (shown === cause ? raw : code)) };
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
    if (!seen) { rows.set(key, { ...e, examples: [...e.examples], records: [...(e.records ?? [])] }); continue; }
    seen.count += e.count;
    seen.unnamed += e.unnamed;
    if (e.items) seen.items = (seen.items ?? 0) + e.items;
    for (const x of e.examples) seen.examples.push(x);
    // The id names the answer, not who got it.
    for (const x of e.records ?? []) if (!seen.records!.some((y) => y.id === x.id)) seen.records!.push(x);
  }
  const order = Object.keys(SIDE_LABEL);
  return [...rows.values()].sort((a, b) => order.indexOf(a.side) - order.indexOf(b.side) || b.count - a.count);
}

/** What one resource's backup left out. `owner` (run view) puts the user in front of every example. */
export function exclusionsOf(r: BatchChildResource, owner?: string): Exclusion[] {
  const out: Exclusion[] = [];
  const add = (cause: Cause, count: number, unit: Exclusion['unit'], rest: Partial<Exclusion> = {}) => {
    if (cause.side === 'link') return;
    const names = rest.examples ?? [];
    out.push({ unnamed: 0, ...cause, side: cause.side, count, unit, ...rest,
      examples: owner ? (names.length ? names.map((x) => `${owner}, ${x}`) : [owner]) : names });
  };
  const chat = (c: { chatId: string; name?: string | null }) => `${owner ? 'chat' : 'Chat'} “${c.name || c.chatId}”`;
  const withReason = (c: { chatId: string; name?: string | null; reason?: string | null }) => chat(c) + (c.reason ? `: ${c.reason}` : '');

  /** Microsoft's answers behind an item: the one attached to it; where no cause is proven, else those of this backup with
      the same status and code (a record stands for every failure with that answer). Never for a cause that is known. */
  const records = (side: CauseSide, attached: ProviderError | undefined, match: (e: ProviderError) => boolean): ProviderError[] =>
    side !== 'unknown' && side !== 'owed' ? []
      : attached ? [attached]
      : side === 'unknown' ? (r.providerErrors ?? []).filter(match) : [];
  const sameAnswer = (status?: number | null, code?: string | null) => (e: ProviderError) =>
    !!(status || code) && (!status || e.status === status) && (!code || e.code === code);

  const files = r.chatSourceExclusions;
  const fileLine = (c: { chatId: string; name?: string | null }, count: number, names: string[], certain = true) => {
    const more = count - names.length;
    const what = !names.length ? plural(count, 'file')
      : !certain ? `${plural(count, 'file')}, among ${names.join(', ')}`
      : names.join(', ') + (more > 0 ? ` and ${more.toLocaleString()} more` : '');
    return `${chat(c)}: ${what}`;
  };
  let explained = 0;
  for (const x of files?.reasons ?? []) {
    explained += x.files;
    const { cause, answer } = fileCause(x, true);
    add(cause, x.files, 'file', { answer, records: records(cause.side, x.providerError, sameAnswer(x.httpStatus, x.code)),
      examples: [...(x.site ? [placeLine(x)] : []), ...(x.examples ?? []).map((c) => fileLine(c, c.count, c.files))] });
  }
  for (const c of files?.reasons ? [] : files?.chats ?? []) {   // backups of older builds: per chat only
    for (const x of c.reasons) {
      explained += x.count;
      const { cause, answer } = fileCause(x, false);
      // Its names are per chat: with several reasons nobody knows which file had which.
      add(cause, x.count, 'file', { answer, records: records(cause.side, undefined, sameAnswer(x.httpStatus, x.code)), examples: [fileLine(c, x.count, c.examples, c.reasons.length === 1)] });
    }
  }
  const counted = (files?.metadataOnlyItems ?? 0) - explained;
  if (counted > 0) {
    add({ side: 'unknown', text: 'No reason is listed for these files: the backup lists at most 50 chats and causes, and older backups kept only a count.' },
      counted, 'file');
  }

  const noted = (unit: Exclusion['unit'], count: number, f: Omit<FolderExclusion, 'folders'> & Partial<NotedExclusion>, items?: number | null) => {
    const { cause: own, status } = lookup(f.kind);
    const cause = sided(own, f.side, f.reason, f.kind);
    const names = [...f.paths.map((p) => p || '(root)'), ...(f.examples ?? [])];
    add(cause, count, unit, {
      records: records(cause.side, f.providerError, sameAnswer(f.httpStatus ?? status, f.code)),
      answer: answerOf(cause.side, f.httpStatus ?? status, [f.code, f.innerCode].filter(Boolean).join(' / '), cause !== own && !f.side && cause.text !== f.kind && f.kind),
      // An item's paths are its folders, not its name.
      items: items || undefined, examples: names, unnamed: names.length && unit !== 'item' ? Math.max(0, count - names.length) : 0 });
  };
  for (const f of [...(r.archiveProviderGaps ?? []), ...(r.mailSourceExclusions ?? [])]) noted('folder', f.folders, f, f.missing);
  r.archiveItemErrors?.forEach((f) => noted('item', f.count, f));
  r.attachmentLinks?.forEach((f) => noted('attachment', f.count, f));
  r.groupPostAttachments?.forEach((f) => noted(f.kind === 'group_attachments_left' ? 'conversation' : 'attachment', f.count, f));
  r.noMailbox?.forEach((f) => noted('mailbox', f.count, f));
  r.mailFolderGaps?.forEach((f) => noted('folder', f.count, f, f.missing));
  r.attachmentsSkippedReasons?.forEach((f) => noted('message', f.count, f));

  for (const [code, count] of Object.entries(r.attachmentsSkippedReasons ? {} : r.attachmentsSkipped ?? {})) {
    const { cause, status } = lookup(code);
    if (count > 0) add(cause ?? { side: 'unknown', text: code }, count, 'message', { answer: cause && answerOf(cause.side, status) });
  }

  for (const g of r.archiveGaps?.items ?? []) {
    if (r.archiveItemErrors?.some((f) => f.kind === g.kind)) continue;   // the same items, already listed with their side
    const side = sideOr(g.side, 'owed');
    add({ side, text: `Online Archive: ${gapKindLabel(g.kind.split(':')[0])}` }, g.count, 'item',
      { answer: answerOf(side, null, null, g.kind), records: records(side, g.providerError, sameAnswer(null, g.kind.split(':')[1])), examples: g.top_paths.map((p) => `${p.path || '(root)'} (${p.count.toLocaleString()})`) });
  }
  for (const g of r.archiveGaps?.folders ?? []) {
    const side = sideOr(g.side, 'owed');
    add({ side, text: g.status ? 'Online Archive: folder not read' : `Online Archive: ${gapKindLabel(g.kind)}` }, g.count, 'folder',
      { answer: answerOf(side, Number(g.status), null, !g.status && g.kind), records: records(side, g.providerError, sameAnswer(Number(g.status))), examples: g.paths.map((p) => p || '(root)'),
        unnamed: Math.max(0, g.count - g.paths.length) });
  }

  const gaps = r.chatGaps;
  if (gaps) {
    // The backend's reason lists the open files' answers, e.g. "attachments unresolved: 2 (423 notAllowed ×2)".
    const causeOf = (c: ChatGap): Cause => {
      if (c.side) return { side: sideOr(c.side, 'owed'), text: c.text || NOT_READ.text };
      if (/\b423\b/.test(c.reason ?? '')) return { side: 'owed', text: 'Microsoft 365 reports files in the chat as locked. The backup keeps asking; when the answer stays the same for about two days, the files are listed as refused by Microsoft.' };
      return NOT_READ;
    };
    for (const c of gaps.incomplete) {
      const cause = causeOf(c);
      const answers = [...(c.reason ?? '').matchAll(/\b([45]\d\d) (\w+)/g)].map((m) => sameAnswer(Number(m[1]), m[2]));
      add(cause, 1, 'chat', { examples: [withReason(c)],
        records: records(cause.side, c.providerError, (e) => e.resource?.chat === c.chatId || answers.some((same) => same(e))) });
    }
    const unnamed = Math.max(gaps.incompleteCount, gaps.incompleteTotal) - gaps.incomplete.length;
    if (unnamed > 0) add(NOT_READ, unnamed, 'chat', { unnamed });
    if (gaps.inaccessibleTotal > 0) {
      add(sided({ side: 'absent', text: 'Microsoft did not give the backup these chats.' }, gaps.inaccessible[0]?.side, null, NOT_IN_IT), gaps.inaccessibleTotal, 'chat',
        { examples: gaps.inaccessible.map(withReason), unnamed: gaps.inaccessibleTotal - gaps.inaccessible.length });
    }
    const elsewhere = gaps.externalTenant ?? [];
    if (elsewhere.length) {
      const total = Math.max(gaps.externalTenantTotal ?? 0, elsewhere.length);
      add(sided({ side: 'refused', text: "The chat is hosted by another organization. Microsoft lets only that organization's apps read it." }, elsewhere[0].side, null, NOT_IN_IT), total, 'chat',
        { examples: elsewhere.map(chat), unnamed: total - elsewhere.length });
    }
  }

  const type = TYPE_LABEL[r.type] || r.type;
  // Run view only: a workload's own row already shows its license skip, and its reason.
  if (owner && r.skippedNoLicense) {
    add({ side: 'tenant', text: 'The user has no Microsoft 365 license for this workload.', action: 'Assign the license; backups then include it on their own.' },
      1, 'backup', { examples: [`${type}: no ${r.licenseHint || 'Microsoft 365'} license`] });
  }
  // The unfinished parts are listed above. What is settled (refused, tenant) is on finished backups too: it does not explain this.
  const listed = r.archiveGaps || r.mailFolderGaps || r.chatGaps?.incompleteCount || out.some((g) => g.side === 'owed');
  if ((r.status === 'PARTIAL' || r.status === 'FAILED') && !listed && (owner || r.providerErrors?.length)) {
    add({ side: 'owed', text: 'The backup did not complete. Its own reason is given with it.' }, 1, 'backup',
      { examples: owner ? [`${type}: ${r.reason || r.status}`] : [], records: r.providerErrors });
  }
  return merge(out);
}

/** The whole run: every user's and workload's exclusions, one row per cause. */
export function collectExclusions(resources: BatchChildResource[]): Exclusion[] {
  return merge(resources.flatMap((p) => [p, ...(p.children ?? [])].flatMap((r) => exclusionsOf(r, p.displayName || p.resourceId))));
}

/** What is missing from the backup: not what held nothing to back up. */
export const leftOut = (groups: Exclusion[]): Exclusion[] => groups.filter((g) => g.side !== 'none');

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

/** "Done" is for a run that has everything; kept links and what held nothing to back up ("none") miss nothing. */
export const hasLeftOut = (sides: ActivityItem['exclusionSides']): boolean =>
  Object.entries(sides ?? {}).some(([side, count]) => side !== 'none' && (count ?? 0) > 0);
export const runStatusLabel = (status: string, sides: ActivityItem['exclusionSides']): string =>
  status === 'Done' && hasLeftOut(sides) ? 'Completed with exclusions' : status;
/** The run's sentence without its closing "Not counted: 24 links with nothing to back up.": kept links are not shown. */
export const runSummary = (sentence: ActivityItem['exclusionSummary']) => sentence?.replace(/ Not counted: [^.]*\blinks?\b[^.]*\.$/, '');

/** What an admin pastes to support: the whole record, nothing left out. */
export const recordText = (record: ProviderError): string => JSON.stringify(record, null, 2);
