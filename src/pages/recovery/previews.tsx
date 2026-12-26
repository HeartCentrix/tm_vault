import React, { useState, useEffect, useMemo } from 'react';
import { API } from '../../config/api';
import { type RecoveryItem } from '../../services/recovery';
import { SnapshotService, type CalendarEvent } from '../../services/snapshot';
import {
  type GraphAttachment,
  type MessageReference,
  type GraphRecord,
  type Recipient,
  type Mention,
  type Attendee,
  type SystemEvent,
} from '../../services/snapshotTypes';
import { graphDueDate } from '../../services/snapshotValues';
import { archiveState } from '../../utils/archiveItem';
import { cardText } from '../../utils/cardText';
import { fmtLocal, parseAsUtc, fmtLocalDate } from '../../utils/datetime';
import { CardBoxes } from './cardBox';
import { calEventTitle, sanitizeHtml, formatSize } from './shared';

// ==================== Teams chat helpers ====================
type QuotedMessage = { messageId: string; preview: string; senderName: string };

const MESSAGE_REF_TYPES = new Set(['messageReference', 'forwardedMessageReference']);

function isMessageReferenceAttachment(att: GraphAttachment): boolean {
  return MESSAGE_REF_TYPES.has((att?.contentType || '').trim());
}

/** Cards are UI elements, not file attachments. Their `name` field is just the
 *  GUID `itemid`, which surfaces as a useless "9185cd56-..." chip when we
 *  render them in the attachment row. Their text shows in the message
 *  (CardBoxes). A Loop component is a file: it keeps its chip. */
const isInlineCardAttachment = (att: GraphAttachment): boolean => cardText(att) !== null;
const isLoopCard = (contentType?: string | null) => /\.card\.fluidembedcard$/i.test((contentType || '').trim());

/** A chat attachment row only makes sense to render as a chip if it
 *  represents real downloadable content (file reference, image, etc.)
 *  rather than a quoted message reply or an inline card. */
function isRenderableChatAttachment(att: GraphAttachment): boolean {
  return !isMessageReferenceAttachment(att) && !isInlineCardAttachment(att);
}

/** Extract Teams quoted-reply metadata from `attachments`. Graph stores
 *  the quoted message as a JSON string in `attachment.content` with
 *  shape `{ messageId, messagePreview, messageSender: { user: { displayName } } }`. */
function parseMessageReferences(attachments: GraphAttachment[]): QuotedMessage[] {
  const out: QuotedMessage[] = [];
  for (const att of attachments || []) {
    if (!isMessageReferenceAttachment(att)) continue;
    let parsed: MessageReference | null = null;
    const c = att?.content;
    if (typeof c === 'string') {
      try { parsed = JSON.parse(c); } catch { parsed = null; }
    } else if (c && typeof c === 'object') {
      parsed = c;
    }
    const messageId = String(parsed?.messageId || att?.id || '');
    const rawPreview = parsed?.messagePreview || '';
    // Preview is plain text already; collapse any stray whitespace.
    const preview = String(rawPreview).replace(/\s+/g, ' ').trim();
    const senderName = parsed?.messageSender?.user?.displayName
      || parsed?.messageSender?.application?.displayName
      || '';
    if (messageId || preview) {
      out.push({ messageId, preview, senderName });
    }
  }
  return out;
}

/** Remove `<attachment id="..."></attachment>` placeholders from a chat
 *  body's HTML for ids we've already rendered as a quote block.
 *  Teams inlines these empty custom elements as a marker; without
 *  handling, the id can surface as visible text in certain renderers. */
function stripAttachmentPlaceholders(html: string, ids: Set<string>): string {
  if (!ids.size) return html;
  return html.replace(/<attachment[^>]*\sid=["']([^"']+)["'][^>]*>\s*<\/attachment>/gi, (m, id) => ids.has(id) ? '' : m);
}

// ==================== Specialized Preview Components ====================
type ItemAttachments = Awaited<ReturnType<typeof SnapshotService.getItemAttachments>>;

const emptyAttachments: ItemAttachments = [];

// Both callers remount on snapshot or item changes, including when the
// same message appears in consecutive snapshots.
function useItemAttachments(snapshotId: string, itemId: string, active = true) {
  const [result, setResult] = useState<ItemAttachments | 'failed' | null>(null);
  const enabled = Boolean(snapshotId && itemId);
  const loading = enabled && active && result === null;
  useEffect(() => {
    if (!loading) return;
    const controller = new AbortController();
    const { signal } = controller;
    SnapshotService.getItemAttachments(snapshotId, itemId, signal)
      .then(rows => {
        if (!signal.aborted) setResult(Array.isArray(rows) ? rows : 'failed');
      })
      .catch(() => { if (!signal.aborted) setResult('failed'); });
    return () => controller.abort();
  }, [loading, snapshotId, itemId]);

  return {
    rows: Array.isArray(result) ? result : emptyAttachments,
    idle: enabled && !active && (result === null || result === 'failed'),
    loading,
    failed: result === 'failed',
    retry: () => setResult(null),
  };
}

function AttachmentStatus({ request }: { request: ReturnType<typeof useItemAttachments> }) {
  if (request.failed) return (
    <span role="alert">
      Could not load attachments. <button type="button" onClick={request.retry}>Retry attachments</button>
    </span>
  );
  return (
    <span role="status" className="email-ol-attach-chip">
      {request.loading ? 'Loading attachments…' : 'No attachments available in this snapshot.'}
    </span>
  );
}

export function EmailPreview({ item }: { item: RecoveryItem }) {
  return <EmailMessage key={JSON.stringify([item.snapshotId, item.id])} item={item} />;
}

function EmailMessage({ item }: { item: RecoveryItem }) {
  const raw = item.metadata?.raw || {};

  // The mail LIST now ships without bodies (?bodies=none — a 50-row
  // page went from ~471KB to ~45KB), so the selected email's body is
  // fetched here on demand. getItemDetail returns the row's full
  // metadata.raw, whose shape matches the slim raw minus the stripping.
  //
  const listHasBody = !!(raw.body?.content || item.body);
  const [detail, setDetail] = useState<{ forId: string; raw: Pick<GraphRecord, 'body'> } | null>(null);
  // Failure is also stored per-item-id — like `detail`, an ungated
  // boolean would flash the previous email's error state for a frame
  // after switching selection (effects run post-paint).
  const [failedForId, setFailedForId] = useState<string | null>(null);
  // Bumping this refires the fetch effect — clicking Retry is the only
  // way to re-request the same item (its identity never changes).
  const [bodyFetchNonce, setBodyFetchNonce] = useState(0);
  const needsBody = !listHasBody && !!item.snapshotId && !!item.id;
  useEffect(() => {
    if (!needsBody) return;
    let cancelled = false;
    (async () => {
      try {
        const d = await SnapshotService.getItemDetail(item.snapshotId, item.id);
        const r = d?.metadata?.raw || d?.metadata || null;
        if (r && typeof r === 'object' && Object.keys(r).length > 0) {
          if (!cancelled) setDetail({ forId: item.id, raw: r });
          return;
        }
        // An EMPTY detail raw means a legacy blob-backed email: the
        // message JSON lives only in blob storage, so fall through to
        // the content endpoint — the same source handleItemSelect's
        // hydration uses. Owning the fallback here (instead of
        // treating {} as failure) kills the false "Couldn't load"
        // flash while hydration races, and makes Retry actually hit
        // the body's real source for this population.
        if (cancelled) return;  // don't fetch a full blob body for an abandoned item
        const c = await SnapshotService.getItemContent(item.snapshotId, item.id);
        const cr = c?.content;
        if (!cancelled) {
          if (cr && typeof cr === 'object' && Object.keys(cr).length > 0) {
            setDetail({ forId: item.id, raw: cr });
          } else {
            setFailedForId(item.id);
          }
        }
      } catch {
        if (!cancelled) setFailedForId(item.id);
      }
    })();
    return () => { cancelled = true; };
  }, [needsBody, item.snapshotId, item.id, bodyFetchNonce]);

  // Body fields prefer the lazily-fetched detail (when it belongs to
  // THIS item); header fields stay on the list row's slim raw
  // (subject/from/recipients survive slimming). Everything is gated on
  // needsBody: when getItemContent hydrates a legacy blob-backed
  // email's raw onto the item (needsBody flips false), the hydrated
  // body must win over any stale lazy-fetch result or failure flag.
  const detailRaw = needsBody && detail && detail.forId === item.id ? detail.raw : null;
  const bodyFetchFailed = needsBody && failedForId === item.id;
  const bodyLoading = needsBody && !detailRaw && !bodyFetchFailed;
  const bodyRaw = detailRaw || raw;
  const from = raw.from?.emailAddress || {};
  const toList: Recipient[] = raw.toRecipients || [];
  const ccList: Recipient[] = raw.ccRecipients || [];
  const subject = raw.subject || item.subject || item.name || '(No subject)';
  const bodyContent = String(bodyRaw.body?.content || item.body || item.preview || item.bodyPreview || '');
  const isHtml = bodyRaw.body?.contentType === 'html';
  const sentAt = raw.sentDateTime || raw.receivedDateTime || item.date;
  const fromStr = [from.name, from.address ? `<${from.address}>` : ''].filter(Boolean).join(' ') || item.from || '—';
  const toStr = toList.map((r) => { const e = r.emailAddress || {}; return e.name ? `${e.name} <${e.address}>` : (e.address || ''); }).join('; ');

  const request = useItemAttachments(item.snapshotId, item.id);
  const attachments = request.rows;

  const fmtBytes = (n: number) => {
    if (!n) return '';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  };

  const hasAny = attachments.length > 0 || raw.hasAttachments || request.failed;

  // Replace cid references with object URLs owned by this preview.
  // Release them when retrying or leaving the message.
  const [inline, setInline] = useState<{ urls: Map<string, string>; failed: boolean } | null>(null);
  const [inlineAttempt, setInlineAttempt] = useState(0);
  useEffect(() => {
    if (!isHtml || !item.snapshotId || !attachments.length) return;
    const controller = new AbortController();
    const created: string[] = [];
    (async () => {
      const urls = new Map<string, string>();
      let failed = false;
      for (const a of attachments) {
        if (!a.contentId || !a.resolved) continue;
        try {
          const response = await fetch(API.SNAPSHOTS.ITEM_CONTENT(item.snapshotId, a.id), {
            signal: controller.signal,
          });
          if (!response.ok) { failed = true; continue; }
          const blob = await response.blob();
          if (controller.signal.aborted) return;
          const url = URL.createObjectURL(blob);
          created.push(url);
          urls.set(a.contentId.replace(/^<|>$/g, '').toLowerCase(), url);
        } catch {
          if (controller.signal.aborted) return;
          failed = true;
        }
      }
      if (!controller.signal.aborted) setInline({ urls, failed });
    })();
    return () => {
      controller.abort();
      for (const url of created) URL.revokeObjectURL(url);
    };
  }, [isHtml, item.snapshotId, attachments, inlineAttempt]);
  const cidBlobUrls = inline?.urls;

  const renderedBody = useMemo(() => {
    if (!isHtml || !bodyContent) return bodyContent;
    if (!cidBlobUrls?.size) return bodyContent;
    return bodyContent.replace(
      /src=(["'])cid:<?([^"'>]+?)>?\1/gi,
      (match, q, cid) => {
        const url = cidBlobUrls.get(String(cid).toLowerCase());
        return url ? `src=${q}${url}${q}` : match;
      },
    );
  }, [isHtml, bodyContent, cidBlobUrls]);

  return (
    <div className="email-preview">
      <div className="email-ol-header">
        <div className="email-ol-meta">
          <div className="email-ol-row"><span className="email-ol-label">From:</span><span className="email-ol-val">{fromStr}</span></div>
          {toStr && <div className="email-ol-row"><span className="email-ol-label">To:</span><span className="email-ol-val">{toStr}</span></div>}
          {ccList.length > 0 && (
            <div className="email-ol-row">
              <span className="email-ol-label">Cc:</span>
              <span className="email-ol-val">{ccList.map((r) => r.emailAddress?.address).join('; ')}</span>
            </div>
          )}
          <div className="email-ol-subject">{subject}</div>
          {hasAny && (
            <div className="email-ol-attachments">
              <svg viewBox="0 0 24 24" fill="none" stroke="#555" strokeWidth="2" style={{width:13,height:13,flexShrink:0}}>
                <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/>
              </svg>
              {attachments.length === 0
                ? <AttachmentStatus request={request} />
                : attachments.map((a) => {
                    const label = a.size ? `${a.name} · ${fmtBytes(a.size)}` : a.name;
                    if (a.resolved && item.snapshotId) {
                      // Hits the backend content endpoint with ?download=1,
                      // which sets Content-Disposition so the browser
                      // downloads with the original filename.
                      return (
                        <a
                          key={a.id}
                          className="email-ol-attach-chip email-ol-attach-link"
                          href={API.SNAPSHOTS.ITEM_CONTENT_DOWNLOAD(item.snapshotId, a.id)}
                          download={a.name || undefined}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={`Download ${a.name}`}
                        >
                          {label}
                        </a>
                      );
                    }
                    // Unresolved referenceAttachment — show the source URL
                    // if we have one, else just show the name as metadata.
                    if (a.sourceUrl) {
                      return (
                        <a
                          key={a.id}
                          className="email-ol-attach-chip email-ol-attach-link"
                          href={a.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Open original share link"
                        >
                          {label} ↗
                        </a>
                      );
                    }
                    return <span key={a.id} className="email-ol-attach-chip">{label}</span>;
                  })
              }
            </div>
          )}
        </div>
        {sentAt && (
          <div className="email-ol-date">
            {fmtLocal(sentAt, {month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',hour12:true})}
          </div>
        )}
      </div>
      <div className="email-body">
        {inline?.failed && (
          <div role="alert">
            Some inline images could not be loaded.{' '}
            <button type="button" onClick={() => { setInline(null); setInlineAttempt(n => n + 1); }}>
              Retry inline images
            </button>
          </div>
        )}
        {bodyLoading
          ? <div className="email-plain" style={{ color: '#888', padding: '12px 0' }}>Loading message…</div>
          : bodyFetchFailed
            // Without this, a failed detail fetch would render the
            // ~255-char bodyPreview indistinguishably from a genuinely
            // short email — dangerous when someone is exporting
            // evidence from a backup.
            ? (
              <div className="email-plain" style={{ color: '#888', padding: '12px 0' }}>
                Couldn't load the full message.{' '}
                <button
                  type="button"
                  onClick={() => { setFailedForId(null); setBodyFetchNonce(n => n + 1); }}
                  style={{ background: 'none', border: 'none', color: '#4a9eda', cursor: 'pointer', padding: 0, textDecoration: 'underline', font: 'inherit' }}
                >
                  Retry
                </button>
                {bodyContent ? <pre className="email-plain" style={{ marginTop: 8 }}>{`Preview: ${bodyContent}`}</pre> : null}
              </div>
            )
            : isHtml
              ? <iframe srcDoc={renderedBody} sandbox="allow-same-origin" className="email-iframe" title="email-body" />
              : <pre className="email-plain">{bodyContent || 'No content'}</pre>
        }
      </div>
    </div>
  );
}

export function ChatPreview({ item }: { item: RecoveryItem }) {
  const raw = item.metadata?.raw || {};
  const sender = raw.from?.user?.displayName || raw.from?.application?.displayName || item.sender || 'Unknown';
  const senderInitials = sender.split(' ').map((w: string) => w[0]).join('').toUpperCase().slice(0, 2);
  const rawBody = raw.body?.content || item.body || item.preview || '';
  const attachments: GraphAttachment[] = raw.attachments || [];
  // Teams replies reference the quoted message via a messageReference
  // attachment. The `content` field is JSON with messageId + messagePreview
  // + messageSender. Extract those so we can render a quote block and
  // strip the <attachment id="..."> placeholders Graph inlines in the
  // body HTML (otherwise the empty custom element leaves the raw id
  // visible in the rendered message).
  const quotedRefs = parseMessageReferences(attachments);
  const quotedIds = new Set(quotedRefs.map(q => q.messageId));
  // Strip <img> (Graph hostedContents → 401s) and inline reply
  // placeholders we've already surfaced as a quote block.
  const bodyContent = typeof rawBody === 'string'
    ? stripAttachmentPlaceholders(rawBody.replace(/<img[^>]*>/gi, ''), quotedIds)
    : rawBody;
  const isHtml = (raw.body?.contentType || item.bodyContentType) === 'html';
  const sentAt = raw.createdDateTime || item.date;
  // Real file/card attachments — excludes messageReference pointers which
  // render as the quote block above the body.
  const realAttachments = attachments.filter(isRenderableChatAttachment);
  const mentions: Mention[] = raw.mentions || [];
  const isDeleted = raw.deletedDateTime != null;
  // chatTopic / channelName ride at the TOP level of the recovery item
  // (see snapshot-service _fmt — they are NOT under metadata). The
  // folder_path fallback is last-resort and intentionally a no-op when
  // the topic resolved (so we never expose the "chats/Group Chat (19:xxx)"
  // synthetic write-time fallback that may be baked into legacy rows).
  const context = item.chatTopic || item.metadata?.chatTopic
    || item.channelName || item.metadata?.channelName
    || item.folderPath?.replace('chats/', '').replace('channels/', '') || '';

  return (
    <div className="chat-preview">
      {context && <div className="chat-context-label">{context}</div>}
      <div className={`chat-bubble-wrap${isDeleted ? ' deleted' : ''}`}>
        <div className="chat-avatar">{senderInitials}</div>
        <div className="chat-bubble">
          <div className="chat-bubble-header">
            <span className="chat-sender">{sender}</span>
            {sentAt && <span className="chat-time">{fmtLocal(sentAt)}</span>}
            {item.itemType === 'TEAMS_MESSAGE_REPLY' && <span className="chat-reply-badge">Reply</span>}
          </div>
          {quotedRefs.length > 0 && (
            <div className="chat-quote-stack">
              {quotedRefs.map((q, i) => (
                <div key={i} className="chat-quote">
                  <div className="chat-quote-sender">
                    {q.senderName ? `${q.senderName} wrote:` : 'In reply to:'}
                  </div>
                  <div className="chat-quote-body">{q.preview || <em>(quoted message)</em>}</div>
                </div>
              ))}
            </div>
          )}
          {isDeleted
            ? <div className="chat-deleted">This message was deleted</div>
            : isHtml
              ? <div className="chat-body" dangerouslySetInnerHTML={{ __html: sanitizeHtml(bodyContent) }} />
              : <div className="chat-body">{bodyContent || <em>No content</em>}</div>
          }
          {!isDeleted && <CardBoxes attachments={attachments} />}
          {realAttachments.length > 0 && (
            <div className="chat-attachments">
              {realAttachments.map((a, i: number) => (
                <div key={i} className="chat-attachment-chip">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: 12, height: 12 }}>
                    <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
                  </svg>
                  {isLoopCard(a.contentType) ? 'Loop component' : a.name || 'Attachment'}
                </div>
              ))}
            </div>
          )}
          {mentions.length > 0 && (
            <div className="chat-mentions">
              {mentions.map((m, i: number) => (
                <span key={i} className="chat-mention">
                  @{m.mentioned?.user?.displayName || m.mentionText}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// A stored contact name that is really a placeholder, not a name. The
// backup path persists the literal string "(unnamed)" into the row's
// `name`/`displayName` when Graph returned no displayName (163 of 163
// rows carry it in the DB for the pilot account; snapshot-service
// re-hydrates 152 of them from the blob, leaving 11 genuinely nameless).
// Treated as "no name" everywhere so the UI can fall back to something
// identifying instead of rendering the placeholder — and so the avatar
// stops taking its initial from the "(" (QA TMV-017).
function isPlaceholderContactName(v: unknown): boolean {
  const s = String(v ?? '').trim().toLowerCase();
  return s === '' || s === '(unnamed)' || s === '(no name)';
}

// Initials that ignore punctuation. "(unnamed)" used to render a "("
// avatar; a fallback of "aaron@prodatacomm.com" should read "A", not "".
function contactInitials(name: string): string {
  const letters = name
    .split(/\s+|@|\./)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter(Boolean);
  if (letters.length === 0) return '?';
  return letters.slice(0, 2).map((w) => w[0].toUpperCase()).join('');
}

// Normalise the two contact shapes the API can hand us into one.
//
// 2026-08-11 (QA TMV-018): the detail pane rendered only name / title /
// Created because it read ONLY the Graph shape — `emailAddresses`,
// `businessPhones`, `mobilePhone`. /contacts returns each row with BOTH
// a flat projection (`emails: ["aaron@prodatacomm.com"]`, `phones`,
// `primaryEmail`, `companyName`, `jobTitle`) and, when the blob
// hydration succeeds, a Graph-shaped `metadata.raw`. When hydration is
// skipped or the row predates it, `metadata.raw` is the flat row itself
// (see SnapshotService.listItems' raw injection) and every Graph-shaped
// read missed, hiding email + phone that were sitting right there.
// 149 of this account's 163 contacts carry an email in the flat field.
type ContactFields = {
  displayName?: string;
  givenName?: string;
  surname?: string;
  companyName?: string;
  jobTitle?: string;
  department?: string;
  officeLocation?: string;
  createdDateTime?: string;
  /** Graph shape */
  emailAddresses?: Array<{ address?: string; name?: string }>;
  businessPhones?: string[];
  homePhones?: string[];
  mobilePhone?: string;
  /** Flat /contacts projection */
  emails?: string[];
  phones?: string[];
  primaryEmail?: string;
};

type ContactLike = ContactFields & {
  name?: string;
  createdAt?: string;
  metadata?: { raw?: ContactFields };
};

function normalizeContact(item: ContactLike) {
  const raw: ContactFields = item.metadata?.raw || {};
  const graphEmails: Array<{ address?: string; name?: string }> =
    Array.isArray(raw.emailAddresses) ? raw.emailAddresses : [];
  const flatEmails: Array<string> = [
    ...(Array.isArray(item.emails) ? item.emails : []),
    ...(Array.isArray(raw.emails) ? raw.emails : []),
    ...(item.primaryEmail ? [item.primaryEmail] : []),
    ...(raw.primaryEmail ? [raw.primaryEmail] : []),
  ].filter(Boolean);
  const emails: Array<{ address?: string; name?: string }> = graphEmails.length > 0
    ? graphEmails
    : Array.from(new Set(flatEmails)).map((address) => ({ address }));
  const graphPhones: string[] = [
    ...(raw.businessPhones || []),
    ...(raw.homePhones || []),
    ...(raw.mobilePhone ? [raw.mobilePhone] : []),
  ].filter(Boolean);
  const flatPhones: string[] = [
    ...(Array.isArray(item.phones) ? item.phones : []),
    ...(Array.isArray(raw.phones) ? raw.phones : []),
  ].filter(Boolean);
  const phones = graphPhones.length > 0 ? graphPhones : Array.from(new Set(flatPhones));
  const storedName = raw.displayName || item.displayName || item.name || '';
  const given = raw.givenName || item.givenName || '';
  const surname = raw.surname || item.surname || '';
  const company = raw.companyName || item.companyName || '';
  const title = raw.jobTitle || item.jobTitle || '';
  const primaryEmail = emails[0]?.address || '';
  // Identify the contact with whatever we DO have rather than printing
  // the ingest placeholder: real name → given+surname → email → job
  // title / company.
  const displayName = !isPlaceholderContactName(storedName)
    ? storedName
    : ([given, surname].filter(Boolean).join(' ')
      || primaryEmail
      || [title, company].filter(Boolean).join(' · ')
      || '(no name)');
  return {
    raw, emails, phones, given, surname, company, title,
    primaryEmail, displayName,
    department: raw.department || item.department || '',
    office: raw.officeLocation || item.officeLocation || '',
  };
}

export function ContactPreview({ item }: { item: RecoveryItem }) {
  const c = normalizeContact(item);
  const raw = c.raw;
  const company = c.company;
  const title = c.title;
  const initials = contactInitials(c.displayName);
  const emails = c.emails;
  const phones = c.phones;
  const fullName = [c.given, c.surname].filter(Boolean).join(' ') || c.displayName;
  const created = raw.createdDateTime || item.createdAt;

  return (
    <div className="item-preview">
      <div className="preview-header" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <div className="chat-avatar" aria-hidden style={{ width: 40, height: 40, fontSize: 14 }}>{initials}</div>
        <div>
          <div className="preview-status" style={{ fontSize: 16 }}>{fullName}</div>
          {title && (
            <div style={{ color: '#555', fontSize: 13 }}>{title}</div>
          )}
        </div>
      </div>
      <div className="preview-body">
        {emails.length > 0 && (
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: 11, color: '#6b7280', textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 4 }}>Email</div>
            {emails.map((e, i) => (
              <div key={i} style={{ fontSize: 13 }}>
                <a href={e.address ? `mailto:${e.address}` : undefined} style={{ color: '#D31245' }}>
                  {e.name ? `${e.name} <${e.address}>` : e.address}
                </a>
              </div>
            ))}
          </div>
        )}
        {phones.length > 0 && (
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: 11, color: '#6b7280', textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 4 }}>Phone</div>
            {phones.map((p, i) => <div key={i} style={{ fontSize: 13 }}>{p}</div>)}
          </div>
        )}
        <PreviewLabel label="Company" value={company} />
        <PreviewLabel label="Department" value={c.department} />
        <PreviewLabel label="Office" value={c.office} />
        <PreviewLabel label="Created" value={fmtDate(created)} />
      </div>
    </div>
  );
}

export function ContactItemRow({ item, selected, checked, onSelect, onCheck }: {
  item: RecoveryItem; selected: boolean; checked: boolean;
  onSelect: () => void; onCheck: (e: React.MouseEvent) => void;
}) {
  const c = normalizeContact(item);
  const initials = contactInitials(c.displayName);
  // Don't repeat the email in the trailing slot when it IS the row's
  // headline (placeholder-name fallback).
  const email = c.primaryEmail && c.primaryEmail !== c.displayName ? c.primaryEmail : '';
  const subtitle = [c.title, c.company].filter(Boolean).join(' · ');
  return (
    <div className={`chat-item-row${selected ? ' selected' : ''}`} onClick={onSelect}>
      <input
        type="checkbox"
        checked={checked}
        onChange={() => {}}
        onClick={onCheck}
        aria-label={`Select contact ${c.displayName}`}
      />
      <div className="chat-item-avatar">{initials}</div>
      <div className="chat-item-body">
        <div className="chat-item-header">
          <span className="chat-item-sender">{c.displayName}</span>
          {email && <span className="chat-item-time">{email}</span>}
        </div>
        {subtitle && <div className="chat-item-text">{subtitle}</div>}
      </div>
    </div>
  );
}

export function CalendarPreview({ item }: { item: RecoveryItem | CalendarEvent }) {
  const raw = item.metadata?.raw || {};
  // Flat fallbacks throughout: /calendar rows carry the event as flat
  // fields (subject/start/end/location/organizer/attendees/body/…) and
  // only sometimes a Graph-shaped metadata.raw — for a recurring
  // occurrence raw holds nothing but ids and start/end. Reading raw
  // alone left the detail view blank for exactly the events the QA pass
  // clicked on (TMV-019).
  const subject = calEventTitle(raw.subject || item.subject || item.name);
  const start = raw.start?.dateTime || raw.start?.date || item.start || item.date;
  const end = raw.end?.dateTime || raw.end?.date || item.end;
  const location = (typeof raw.location === 'string' ? raw.location : raw.location?.displayName) || item.location || '';
  const organizer = raw.organizer?.emailAddress?.name
    || raw.organizer?.emailAddress?.address
    || item.organizer
    || item.organizerEmail
    || '';
  const attendees: Attendee[] = raw.attendees || item.attendees || [];
  const body = raw.body?.content || item.body || '';
  const isHtml = (raw.body?.contentType || item.bodyContentType) === 'html';
  const isAllDay = raw.isAllDay ?? item.isAllDay ?? (!raw.start?.dateTime && !!raw.start?.date);
  const isOnline = raw.isOnlineMeeting ?? item.isOnlineMeeting;
  const recurrence = raw.recurrence?.pattern?.type || item.recurrenceType || '';
  const showAs = raw.showAs || item.showAs || '';

  const startDate = parseAsUtc(start);
  const endDate = parseAsUtc(end);

  const eventDay = startDate?.getDate();
  const eventMonth = startDate
    ? startDate.toLocaleString('default', { month: 'long', year: 'numeric' })
    : '';
  const firstDow = startDate
    ? new Date(startDate.getFullYear(), startDate.getMonth(), 1).getDay()
    : 0;
  const daysInMonth = startDate
    ? new Date(startDate.getFullYear(), startDate.getMonth() + 1, 0).getDate()
    : 0;
  const calCells = Array.from({ length: firstDow + daysInMonth }, (_, i) =>
    i < firstDow ? null : i - firstDow + 1
  );

  return (
    <div className="calendar-preview">
      <div className="cal-event-header">
        <div className="cal-event-title">{subject}</div>
        <div className="cal-event-badges">
          {isAllDay && <span className="cal-badge">All day</span>}
          {isOnline && <span className="cal-badge online">Online meeting</span>}
          {recurrence && <span className="cal-badge recur">Recurring · {recurrence}</span>}
          {showAs && <span className="cal-badge status">{showAs}</span>}
        </div>
      </div>

      <div className="cal-layout">
        {startDate && (
          <div className="cal-mini">
            <div className="cal-mini-month">{eventMonth}</div>
            <div className="cal-mini-grid">
              {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map(d => (
                <div key={d} className="cal-mini-dow">{d}</div>
              ))}
              {calCells.map((day, i) => (
                <div
                  key={i}
                  className={`cal-mini-day${day === eventDay ? ' event-day' : ''}${!day ? ' empty' : ''}`}
                >
                  {day ?? ''}
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="cal-event-details">
          {startDate && (
            <div className="cal-detail-row">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: 15, height: 15, flexShrink: 0 }}>
                <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                <line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" />
              </svg>
              <div>
                <div>{startDate.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</div>
                {!isAllDay && (
                  <div className="cal-time">
                    {startDate.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })}
                    {endDate && ` – ${endDate.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })}`}
                  </div>
                )}
              </div>
            </div>
          )}
          {location && (
            <div className="cal-detail-row">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: 15, height: 15, flexShrink: 0 }}>
                <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" />
              </svg>
              <span>{location}</span>
            </div>
          )}
          {organizer && (
            <div className="cal-detail-row">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: 15, height: 15, flexShrink: 0 }}>
                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" />
              </svg>
              <span>Organized by <strong>{organizer}</strong></span>
            </div>
          )}
          {attendees.length > 0 && (
            <div className="cal-detail-row cal-attendees-row">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: 15, height: 15, flexShrink: 0, marginTop: 2 }}>
                <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" />
                <path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" />
              </svg>
              <div className="cal-attendees">
                {attendees.slice(0, 8).map((a, i: number) => {
                  const name = a.emailAddress?.name || a.emailAddress?.address || 'Attendee';
                  const resp = (a.status?.response || '').toLowerCase();
                  return (
                    <span key={i} className={`cal-attendee-chip resp-${resp}`} title={resp}>
                      {name}
                    </span>
                  );
                })}
                {attendees.length > 8 && (
                  <span className="cal-attendee-more">+{attendees.length - 8} more</span>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {body && (
        <div className="cal-event-body">
          {isHtml
            ? <div dangerouslySetInnerHTML={{ __html: sanitizeHtml(body) }} />
            : <pre className="cal-body-plain">{body}</pre>
          }
        </div>
      )}
    </div>
  );
}

// ==================== Workload-specific Preview Components ====================
// Each preview reads from item.metadata.raw (populated by backup handlers) and
// falls back to flat fields. Styles piggyback on the existing .item-preview /
// .preview-* CSS classes plus inline for card-specific details.
function PreviewLabel({ label, value }: { label: string; value: React.ReactNode }) {
  if (value === null || value === undefined || value === '') return null;
  return (
    <div className="preview-meta-row">
      <span className="label">{label}</span>
      <span className="value">{value}</span>
    </div>
  );
}

function fmtDate(v?: string | null): string {
  if (!v) return '';
  try {
    return fmtLocal(v, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
  } catch { return v || ''; }
}

export function OneNotePagePreview({ item }: { item: RecoveryItem }) {
  const raw = item.metadata?.raw || {};
  const title = raw.title || item.name || '(Untitled page)';
  const createdBy = raw.createdByAppId || raw.lastModifiedBy?.user?.displayName || raw.createdBy?.user?.displayName;
  const modified = raw.lastModifiedDateTime || raw.createdDateTime;
  // ONENOTE_PAGE_CONTENT blobs are HTML. When the caller already loaded content
  // into item.content (via get_item_content endpoint) we render it sandboxed.
  const html = item.content || item.htmlContent;
  const isHtmlItem = item.itemType === 'ONENOTE_PAGE_CONTENT' && typeof html === 'string';
  return (
    <div className="item-preview">
      <div className="preview-header">
        <div className="preview-status">{title}</div>
        <PreviewLabel label="Created by" value={createdBy} />
        <PreviewLabel label="Modified" value={fmtDate(modified)} />
        {item.metadata?.notebookId && <PreviewLabel label="Notebook" value={item.metadata.notebookId} />}
        {item.metadata?.sectionId && <PreviewLabel label="Section" value={item.metadata.sectionId} />}
      </div>
      <div className="preview-body">
        {isHtmlItem ? (
          <iframe
            title={title}
            sandbox=""
            srcDoc={html}
            style={{ width: '100%', minHeight: 420, border: '1px solid #e5e7eb', borderRadius: 4 }}
          />
        ) : (
          <p style={{ color: '#6b7280' }}>
            Page metadata only. Load full HTML content via the item content endpoint to render the body.
          </p>
        )}
      </div>
    </div>
  );
}

export function PlannerTaskPreview({ item }: { item: RecoveryItem }) {
  const raw = item.metadata?.raw || {};
  const title = raw.title || item.name;
  const dueDate = graphDueDate(raw.dueDateTime);
  const progress = raw.percentComplete ?? 0;
  const priority = raw.priority;
  const assignees = Object.keys(raw.assignments || {});
  const plan = item.metadata?.planId;
  // Task details (description + checklist + references) live in a sibling item
  // but callers may also inline them on .raw.details for convenience.
  const details = raw.details || {};
  const checklist = details.checklist ? Object.values(details.checklist) : [];
  const description = details.description;
  return (
    <div className="item-preview">
      <div className="preview-header">
        <div className="preview-status">{title}</div>
        <PreviewLabel label="Plan" value={plan} />
        <PreviewLabel label="Due" value={fmtDate(dueDate)} />
        <PreviewLabel label="Priority" value={priority != null ? `P${priority}` : null} />
        <PreviewLabel label="Progress" value={progress != null ? `${progress}%` : null} />
        <PreviewLabel label="Assignees" value={assignees.length ? `${assignees.length} user(s)` : null} />
      </div>
      <div className="preview-body">
        {description && <p style={{ whiteSpace: 'pre-wrap' }}>{description}</p>}
        {checklist.length > 0 && (
          <>
            <div style={{ fontWeight: 600, marginTop: 12, marginBottom: 6 }}>Checklist</div>
            <ul style={{ listStyle: 'none', paddingLeft: 0 }}>
              {checklist.map((c, i: number) => (
                <li key={i} style={{ padding: '4px 0' }}>
                  <span style={{ marginRight: 8 }}>{c.isChecked ? '☑' : '☐'}</span>
                  <span style={{ textDecoration: c.isChecked ? 'line-through' : 'none' }}>{c.title}</span>
                </li>
              ))}
            </ul>
          </>
        )}
        {!description && checklist.length === 0 && (
          <p style={{ color: '#6b7280' }}>No description or checklist items.</p>
        )}
      </div>
    </div>
  );
}

export function PlannerBucketPreview({ item }: { item: RecoveryItem }) {
  const raw = item.metadata?.raw || {};
  return (
    <div className="item-preview">
      <div className="preview-header">
        <div className="preview-status">{raw.name || item.name}</div>
        <PreviewLabel label="Type" value="Planner bucket" />
        <PreviewLabel label="Plan" value={item.metadata?.planId || raw.planId} />
      </div>
      <div className="preview-body">
        <p style={{ color: '#475569' }}>A bucket groups tasks in its plan. Its tasks are listed as separate items and are restored into this bucket.</p>
      </div>
    </div>
  );
}

export function TodoTaskPreview({ item }: { item: RecoveryItem }) {
  const raw = item.metadata?.raw || {};
  const title = raw.title || item.name;
  const body = raw.body?.content;
  const status = typeof raw.status === 'string' ? raw.status : undefined;
  const due = graphDueDate(raw.dueDateTime);
  const importance = raw.importance;
  const subtasks = item.metadata?.checklist || raw.checklistItems || [];
  const linked = item.metadata?.linked || raw.linkedResources || [];
  return (
    <div className="item-preview">
      <div className="preview-header">
        <div className="preview-status">{title}</div>
        <PreviewLabel label="Status" value={status} />
        <PreviewLabel label="Importance" value={importance} />
        <PreviewLabel label="Due" value={fmtDate(due)} />
        <PreviewLabel label="Categories" value={(raw.categories || []).join(', ') || null} />
      </div>
      <div className="preview-body">
        {body && <p style={{ whiteSpace: 'pre-wrap' }}>{body}</p>}
        {subtasks.length > 0 && (
          <>
            <div style={{ fontWeight: 600, marginTop: 12, marginBottom: 6 }}>Subtasks</div>
            <ul style={{ listStyle: 'none', paddingLeft: 0 }}>
              {subtasks.map((c, i: number) => (
                <li key={i} style={{ padding: '4px 0' }}>
                  <span style={{ marginRight: 8 }}>{c.isChecked ? '☑' : '☐'}</span>
                  {c.displayName || c.title}
                </li>
              ))}
            </ul>
          </>
        )}
        {linked.length > 0 && (
          <>
            <div style={{ fontWeight: 600, marginTop: 12, marginBottom: 6 }}>Linked resources</div>
            <ul style={{ paddingLeft: 20 }}>
              {linked.map((l, i: number) => (
                <li key={i} style={{ padding: '2px 0' }}>
                  {l.webUrl && /^https?:/i.test(l.webUrl) ? <a href={l.webUrl} target="_blank" rel="noopener noreferrer">{l.displayName || l.webUrl}</a> : (l.displayName || l.applicationName || l.webUrl)}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}

export function PowerAppPreview({ item }: { item: RecoveryItem }) {
  const raw = item.metadata?.raw || {};
  const props = raw.properties || raw;
  const name = props.displayName || item.name;
  const env = item.metadata?.environmentId || props.environment?.name;
  const owner = props.owner?.displayName || props.createdBy?.displayName;
  const appType = props.appType;
  const created = props.createdTime;
  const modified = props.lastModifiedTime;
  const hasPackage = item.itemType === 'POWER_APP_PACKAGE';
  return (
    <div className="item-preview">
      <div className="preview-header">
        <div className="preview-status">{name}</div>
        <PreviewLabel label="Environment" value={env} />
        <PreviewLabel label="Owner" value={owner} />
        <PreviewLabel label="Type" value={appType} />
        <PreviewLabel label="Created" value={fmtDate(created)} />
        <PreviewLabel label="Modified" value={fmtDate(modified)} />
        {hasPackage && (
          <PreviewLabel
            label="Backup"
            value={<span style={{ color: '#059669', fontWeight: 600 }}>Full package (.zip)</span>}
          />
        )}
      </div>
      <div className="preview-body">
        {hasPackage ? (
          <p>Canvas/model-driven app package stored. Restore reimports into the chosen environment.</p>
        ) : (
          <p>Definition only. Restore requires a package backup (re-run backup with package export).</p>
        )}
      </div>
    </div>
  );
}

export function PowerFlowPreview({ item }: { item: RecoveryItem }) {
  const raw = item.metadata?.raw || {};
  const props = raw.properties || raw;
  const name = props.displayName || item.name;
  const state = props.state;
  const triggerKind = props.definitionSummary?.triggers
    ? Object.keys(props.definitionSummary.triggers)[0]
    : props.trigger?.type;
  const actionCount = props.definitionSummary?.actions
    ? Object.keys(props.definitionSummary.actions).length
    : null;
  const env = item.metadata?.environmentId;
  const connections = item.itemType === 'POWER_FLOW_CONNECTIONS'
    ? (item.metadata?.count || (raw.value || []).length)
    : null;
  const stateColor = state === 'Started' ? '#059669' : state === 'Stopped' ? '#dc2626' : '#6b7280';
  return (
    <div className="item-preview">
      <div className="preview-header">
        <div className="preview-status">{name}</div>
        <PreviewLabel
          label="State"
          value={state ? <span style={{ color: stateColor, fontWeight: 600 }}>{state}</span> : null}
        />
        <PreviewLabel label="Environment" value={env} />
        <PreviewLabel label="Trigger" value={triggerKind} />
        <PreviewLabel label="Actions" value={actionCount} />
        {connections !== null && <PreviewLabel label="Connections" value={`${connections} connection(s)`} />}
      </div>
      <div className="preview-body">
        {item.itemType === 'POWER_FLOW_PACKAGE' && (
          <p><span style={{ color: '#059669', fontWeight: 600 }}>Full package (.zip)</span> captured — restore reimports into the target environment.</p>
        )}
        {item.itemType === 'POWER_FLOW_CONNECTIONS' && (
          <p>Connection references captured. These are reused during restore to keep the flow functional.</p>
        )}
        {item.itemType === 'POWER_FLOW_DEFINITION' && (
          <p>Trigger and action logic captured as JSON. Use package export for full-fidelity restore.</p>
        )}
      </div>
    </div>
  );
}

export function PowerDlpPreview({ item }: { item: RecoveryItem }) {
  const raw = item.metadata?.raw || {};
  const props = raw.properties || raw;
  const name = props.displayName || item.name;
  const classified = props.connectorGroups || [];
  const groupCounts: Record<string, number> = {};
  for (const g of classified) {
    const label = g.classification || 'Unknown';
    groupCounts[label] = (groupCounts[label] || 0) + (g.connectors?.length || 0);
  }
  const envType = props.environmentType;
  return (
    <div className="item-preview">
      <div className="preview-header">
        <div className="preview-status">{name}</div>
        <PreviewLabel label="Scope" value={envType} />
        <PreviewLabel label="Policy type" value={props.policyType} />
        <PreviewLabel label="Created" value={fmtDate(props.createdTime)} />
        <PreviewLabel label="Modified" value={fmtDate(props.lastModifiedTime)} />
      </div>
      <div className="preview-body">
        <div style={{ fontWeight: 600, marginBottom: 6 }}>Connector groups</div>
        {Object.keys(groupCounts).length === 0 ? (
          <p style={{ color: '#6b7280' }}>No connector classification data.</p>
        ) : (
          <ul style={{ listStyle: 'none', paddingLeft: 0 }}>
            {Object.entries(groupCounts).map(([label, count]) => (
              <li key={label} style={{ padding: '4px 0' }}>
                <span style={{ fontWeight: 600, marginRight: 8 }}>{label}:</span>
                {count} connector(s)
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export function FilePreview({ item }: { item: RecoveryItem }) {
  const raw = item.metadata?.raw || {};
  const name = raw.name || item.name;
  const size = raw.size ?? item.contentSize;
  const mime = raw.file?.mimeType || raw.mimeType;
  const checksum = raw.file?.hashes?.quickXorHash || item.contentChecksum;
  const webUrl = raw.webUrl;
  const path = raw.parentReference?.path || item.folderPath;
  return (
    <div className="item-preview">
      <div className="preview-header">
        <div className="preview-status">{name}</div>
        <PreviewLabel label="Size" value={size != null ? formatSize(size) : null} />
        <PreviewLabel label="Type" value={mime} />
        <PreviewLabel label="Path" value={path} />
        <PreviewLabel label="Modified" value={fmtDate(raw.lastModifiedDateTime)} />
        <PreviewLabel label="Checksum" value={checksum ? <code style={{ fontSize: 11 }}>{String(checksum).slice(0, 16)}...</code> : null} />
      </div>
      <div className="preview-body">
        {webUrl
          ? <a href={webUrl} target="_blank" rel="noopener noreferrer">Open in source (may require SSO)</a>
          : <p style={{ color: '#6b7280' }}>No direct link available — restore to retrieve content.</p>}
      </div>
    </div>
  );
}

// ==================== Entra User Relationship Previews ====================
// One dispatcher + four cards for USER_PROFILE and the three relationship subtypes.
// Shared visual language: circular avatar, identity line, a directional accent bar
// on the left that signals relationship direction (↑ manager, ↓ direct report,
// ↔ group membership, ● self). Keeps them feeling like parts of an org view.
function entraInitials(name?: string | null): string {
  if (!name) return '??';
  return name.split(/\s+/).map((w: string) => w[0] || '').join('').toUpperCase().slice(0, 2);
}

function EntraRelationshipCard({
  accent, icon, label, name, subtitle, meta,
}: {
  accent: string;
  icon: React.ReactNode;
  label: string;
  name: string;
  subtitle?: string | null;
  meta?: Array<{ label: string; value: React.ReactNode }>;
}) {
  return (
    <div className="item-preview">
      <div
        className="preview-header"
        style={{
          display: 'flex', gap: 16, alignItems: 'center',
          borderLeft: `4px solid ${accent}`, paddingLeft: 16,
        }}
      >
        <div
          aria-hidden
          style={{
            width: 56, height: 56, borderRadius: '50%',
            background: `${accent}14`, color: accent,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 20, fontWeight: 600, flexShrink: 0,
          }}
        >
          {icon || entraInitials(name)}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '.05em', color: accent, fontWeight: 600 }}>
            {label}
          </div>
          <div style={{ fontSize: 18, fontWeight: 600, color: '#0f172a', marginTop: 2 }}>
            {name}
          </div>
          {subtitle && (
            <div style={{ fontSize: 13, color: '#64748b', marginTop: 2 }}>{subtitle}</div>
          )}
        </div>
      </div>
      {meta && meta.length > 0 && (
        <div className="preview-body">
          {meta.map((m, i) => (
            <PreviewLabel key={i} label={m.label} value={m.value} />
          ))}
        </div>
      )}
    </div>
  );
}

export function EntraUserProfilePreview({ item }: { item: RecoveryItem }) {
  const raw = item.metadata?.raw || {};
  const name = raw.displayName || item.name;
  const email = raw.mail || raw.userPrincipalName;
  return (
    <EntraRelationshipCard
      accent="#7c3aed"
      icon={entraInitials(name)}
      label="User profile"
      name={name}
      subtitle={email}
      meta={[
        { label: 'Job title', value: raw.jobTitle },
        { label: 'Department', value: raw.department },
        { label: 'Office', value: raw.officeLocation },
        { label: 'Mobile', value: raw.mobilePhone },
        { label: 'Business phone', value: (raw.businessPhones || [])[0] },
        { label: 'Account enabled', value: raw.accountEnabled === false ? 'Disabled' : raw.accountEnabled === true ? 'Enabled' : null },
      ]}
    />
  );
}

export function EntraManagerPreview({ item }: { item: RecoveryItem }) {
  const raw = item.metadata?.raw || {};
  const name = raw.displayName || item.name || '(Unknown)';
  const email = raw.mail || raw.userPrincipalName;
  return (
    <EntraRelationshipCard
      accent="#1e40af"
      icon={<span style={{ fontSize: 22 }}>↑</span>}
      label="Reports to"
      name={name}
      subtitle={email}
      meta={[
        { label: 'Job title', value: raw.jobTitle },
        { label: 'Department', value: raw.department },
        { label: 'Office', value: raw.officeLocation },
      ]}
    />
  );
}

export function EntraDirectReportPreview({ item }: { item: RecoveryItem }) {
  const raw = item.metadata?.raw || {};
  const name = raw.displayName || item.name || '(Unknown)';
  const email = raw.mail || raw.userPrincipalName;
  return (
    <EntraRelationshipCard
      accent="#D31245"
      icon={<span style={{ fontSize: 22 }}>↓</span>}
      label="Direct report"
      name={name}
      subtitle={email}
      meta={[
        { label: 'Job title', value: raw.jobTitle },
        { label: 'Department', value: raw.department },
      ]}
    />
  );
}

export function EntraGroupMembershipPreview({ item }: { item: RecoveryItem }) {
  const raw = item.metadata?.raw || {};
  const name = raw.displayName || item.name || '(Unnamed group)';
  const description = raw.description;
  const isSecurity = raw.securityEnabled;
  const isMail = raw.mailEnabled;
  const groupType = [
    isSecurity ? 'Security' : null,
    isMail ? 'Mail-enabled' : null,
    (raw.groupTypes || []).includes('Unified') ? 'Microsoft 365' : null,
    (raw.groupTypes || []).includes('DynamicMembership') ? 'Dynamic' : null,
  ].filter(Boolean).join(' · ');
  return (
    <EntraRelationshipCard
      accent="#d97706"
      icon={<span style={{ fontSize: 20 }}>⌘</span>}
      label="Member of"
      name={name}
      subtitle={groupType || null}
      meta={[
        { label: 'Description', value: description },
        { label: 'Visibility', value: raw.visibility },
        { label: 'Classification', value: raw.classification },
        { label: 'Mail alias', value: raw.mailNickname },
        { label: 'Created', value: fmtDate(raw.createdDateTime) },
      ]}
    />
  );
}

export function EntraUserRelationshipPreview({ item }: { item: RecoveryItem }) {
  const t = item.itemType;
  if (t === 'USER_PROFILE' || t === 'ENTRA_USER_PROFILE') return <EntraUserProfilePreview item={item} />;
  if (t === 'USER_MANAGER') return <EntraManagerPreview item={item} />;
  if (t === 'USER_DIRECT_REPORT') return <EntraDirectReportPreview item={item} />;
  if (t === 'USER_GROUP_MEMBERSHIP') return <EntraGroupMembershipPreview item={item} />;
  return <JsonPreview item={item} />;
}

export function JsonPreview({ item }: { item: RecoveryItem }) {
  // Deliberately-final fallback: pretty-print whatever we have as read-only JSON.
  // Better than the old generic that read item.from/subject/body which usually returned nothing.
  const payload = item.metadata?.raw ?? item.metadata ?? item;
  let serialized: string;
  try { serialized = JSON.stringify(payload, null, 2); } catch { serialized = String(payload); }
  return (
    <div className="item-preview">
      <div className="preview-header">
        <div className="preview-status">{item.name || item.itemType || 'Item'}</div>
        <PreviewLabel label="Type" value={item.itemType} />
        <PreviewLabel label="Size" value={item.contentSize ? formatSize(item.contentSize) : null} />
      </div>
      <div className="preview-body">
        <pre style={{
          background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: 4,
          padding: 12, fontSize: 12, maxHeight: 520, overflow: 'auto', whiteSpace: 'pre-wrap',
        }}>{serialized}</pre>
      </div>
    </div>
  );
}

// Convert ISO-8601 duration (e.g. "PT1H1M30S", "PT45M", "PT12S")
// into a compact human string like "1h 1m 30s". Returns "" on parse
// failure so callers can decide whether to print a label or drop it.
function formatIsoDuration(raw: unknown): string {
  if (!raw || typeof raw !== 'string') return '';
  const m = raw.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/i);
  if (!m) return '';
  const h = m[1] ? parseInt(m[1], 10) : 0;
  const min = m[2] ? parseInt(m[2], 10) : 0;
  const s = m[3] ? Math.round(parseFloat(m[3])) : 0;
  const parts: string[] = [];
  if (h) parts.push(`${h}h`);
  if (min) parts.push(`${min}m`);
  if (s || parts.length === 0) parts.push(`${s}s`);
  return parts.join(' ');
}

// Teams system event renderer. Graph delivers lifecycle messages (members
// joined/left/added, chat renamed, calls started/ended, recordings) with
// body=<systemEventMessage/> and from=null — the actual content is in
// raw.eventDetail. Without this, every such message looks empty in the
// feed. We render them as small centered chips like Teams does.
function formatSystemEvent(eventDetail?: SystemEvent): string | null {
  if (!eventDetail) return null;
  const type = String(eventDetail['@odata.type'] || '');
  // Use ONLY the real display name. userIdentityType ("aadUser") is the
  // identity class, not a user name — falling back to it produced rows
  // like "Akshat Verma added aadUser, aadUser" when Graph omitted names.
  // If the backend resolver also failed to fill displayName, fall back
  // to a generic "someone" rather than leaking the type string.
  const names = (members: NonNullable<SystemEvent['members']>) => {
    const resolved = (members || [])
      .map(m => m?.displayName || m?.user?.displayName)
      .filter(Boolean) as string[];
    if (resolved.length) return resolved.join(', ');
    const count = (members || []).length;
    if (!count) return '';
    return count === 1 ? 'someone' : `${count} members`;
  };
  const initiator =
    eventDetail.initiator?.user?.displayName ||
    eventDetail.initiator?.application?.displayName ||
    'Someone';
  if (type.includes('membersJoinedEventMessageDetail')) {
    const who = names(eventDetail.members || []) || 'someone';
    return `${who} joined the chat`;
  }
  if (type.includes('membersLeftEventMessageDetail')) {
    const who = names(eventDetail.members || []) || 'someone';
    return `${who} left the chat`;
  }
  if (type.includes('membersAddedEventMessageDetail')) {
    const members = eventDetail.members || [];
    const initiatorId = eventDetail.initiator?.user?.id || eventDetail.initiator?.id;
    const others = initiatorId
      ? members.filter((m) => m?.id !== initiatorId)
      : members;
    if (!others.length) {
      return `${initiator} joined the chat`;
    }
    const who = names(others) || 'a member';
    return `${initiator} added ${who}`;
  }
  if (type.includes('membersDeletedEventMessageDetail')) {
    const members = eventDetail.members || [];
    const initiatorId = eventDetail.initiator?.user?.id || eventDetail.initiator?.id;
    const others = initiatorId
      ? members.filter((m) => m?.id !== initiatorId)
      : members;
    if (!others.length) {
      return `${initiator} left the chat`;
    }
    const who = names(others) || 'a member';
    return `${initiator} removed ${who}`;
  }
  if (type.includes('chatRenamedEventMessageDetail')) {
    const next = eventDetail.chatDisplayName || '(no name)';
    return `${initiator} renamed the chat to “${next}”`;
  }
  if (type.includes('callStartedEventMessageDetail')) {
    return `${initiator} started a call`;
  }
  if (type.includes('callEndedEventMessageDetail')) {
    const dur = formatIsoDuration(eventDetail.callDuration);
    return dur ? `Call ended · ${dur}` : 'Call ended';
  }
  if (type.includes('callRecordingEventMessageDetail')) {
    return 'Call recording available';
  }
  if (type.includes('callTranscriptEventMessageDetail')) {
    return 'Call transcript available';
  }
  if (type.includes('teamsAppInstalledEventMessageDetail')) {
    return `${initiator} installed an app`;
  }
  // Fallback — humanise the type name.
  const friendly = type
    .replace('#microsoft.graph.', '')
    .replace(/EventMessageDetail$/, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^./, c => c.toUpperCase());
  return friendly || null;
}

function ChatAttachmentChips({ snapshotId, itemId, selected, attachments, onSelect }: {
  snapshotId: string;
  itemId: string;
  selected: boolean;
  attachments: { name?: string; contentType?: string | null }[];
  onSelect: () => void;
}) {
  // Use the list payload until the user opens this message. Keep completed
  // results on the keyed row when selection moves or another page appends.
  const request = useItemAttachments(snapshotId, itemId, selected);
  if (request.idle) {
    const label = attachments.length === 1
      ? isLoopCard(attachments[0]?.contentType) ? 'Loop component' : attachments[0]?.name || 'attachment'
      : `${attachments.length} attachments`;
    return (
      <div className="chat-item-attachments">
        <button
          type="button"
          className="email-ol-attach-chip chat-show-attachments"
          onClick={event => { event.stopPropagation(); onSelect(); }}
        >
          View {label}
        </button>
      </div>
    );
  }
  const chatAttachments = request.rows.filter(isRenderableChatAttachment);

  const fmtBytes = (n: number) => {
    if (!n) return '';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div className="chat-item-attachments" onClick={(e) => e.stopPropagation()}>
      {chatAttachments.length === 0
        ? <AttachmentStatus request={request} />
        : chatAttachments.map((a) => {
            // A Loop component that was not captured has only its GUID for a name.
            const name = isLoopCard(a.contentType) && !a.resolved ? 'Loop component' : a.name;
            const label = a.size ? `${name} · ${fmtBytes(a.size)}` : name;
            // CHAT_ATTACHMENT with resolved=true → real blob-backed
            // download. Else fall back to the source contentUrl if
            // we have one, else a static label.
            if (a.resolved && snapshotId) {
              return (
                <a
                  key={a.id}
                  className="email-ol-attach-chip email-ol-attach-link"
                  href={API.SNAPSHOTS.ITEM_CONTENT_DOWNLOAD(snapshotId, a.id)}
                  download={a.name || undefined}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={`Download ${a.name}`}
                >📎 {label}</a>
              );
            }
            if (a.sourceUrl) {
              return (
                <a
                  key={a.id}
                  className="email-ol-attach-chip email-ol-attach-link"
                  href={a.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Open original share link"
                >🔗 {label} ↗</a>
              );
            }
            return <span key={a.id} className="email-ol-attach-chip">{label}</span>;
          })}
    </div>
  );
}

export function ChatItemRow({ item, selected, checked, onSelect, onCheck }: {
  item: RecoveryItem; selected: boolean; checked: boolean;
  onSelect: () => void; onCheck: (e: React.MouseEvent) => void;
}) {
  const raw = item.metadata?.raw || {};
  // System-event short-circuit — render as a centered lifecycle chip
  // instead of a sender/body row. Detected by body=<systemEventMessage/>
  // or presence of raw.eventDetail.
  const _bodyHtml = String(raw.body?.content || '');
  const _isSystemEvent =
    !!raw.eventDetail ||
    _bodyHtml.includes('<systemEventMessage/>');
  if (_isSystemEvent) {
    const label = formatSystemEvent(raw.eventDetail) || 'System event';
    const sentAt = raw.createdDateTime || item.date;
    return (
      <div
        className={`chat-item-row chat-item-system${selected ? ' selected' : ''}`}
        onClick={onSelect}
        title={label}
      >
        <input type="checkbox" checked={checked} onChange={() => {}} onClick={onCheck} />
        <div className="chat-system-event">
          <span className="chat-system-event-label">{label}</span>
          {sentAt && (
            // Year included, matching the normal message row below.
            // 2026-08-11 (QA TMV-020): without it a "Sep 7" join event
            // sitting above an "Apr 24" one looked out of order. It
            // wasn't — Sep 7 2023 really does precede Apr 24 2024, and
            // the server returns every thread strictly date-DESC (0
            // order breaks across the 4 largest threads / 200 messages
            // probed). The missing year was the entire illusion.
            <span className="chat-system-event-time">
              {fmtLocal(sentAt, {
                month: 'short', day: 'numeric', year: 'numeric',
                hour: 'numeric', minute: '2-digit', hour12: true,
              })}
            </span>
          )}
        </div>
      </div>
    );
  }
  const sender = raw.from?.user?.displayName || raw.from?.application?.displayName
    // item.name for chat messages is the first 100 chars of body.content,
    // or the message id when body.content is empty (reply-only messages).
    // A numeric-looking id masquerading as a sender is worse than 'Unknown'.
    || (/^\d{10,}$/.test(String(item.name || '')) ? '' : item.name)
    || 'Unknown';
  const senderEmail = item.metadata?.senderEmail || raw.from?.user?.email || raw.from?.user?.userPrincipalName || '';
  const initials = sender.split(' ').map((w: string) => w[0]).join('').toUpperCase().slice(0, 2);
  const rawAttachments: GraphAttachment[] = Array.isArray(raw.attachments) ? raw.attachments : [];
  const quotedRefs = parseMessageReferences(rawAttachments);
  const quotedIds = new Set(quotedRefs.map(q => q.messageId));
  const rawBodyField = raw.body?.content || item.preview || item.body || '';
  // Strip <attachment id="..."> placeholders for quotes we render below,
  // so the visible text isn't an empty residue / visible ID.
  const body = typeof rawBodyField === 'string'
    ? stripAttachmentPlaceholders(rawBodyField, quotedIds)
    : rawBodyField;
  const isHtml = raw.body?.contentType === 'html';
  const sentAt = raw.createdDateTime || item.date;
  // HTML → plain text with structure + entity preservation. Regex-strip
  // collapsed paragraph breaks into one unbreakable line and didn't decode
  // entities (&nbsp;, &amp;, …). Here:
  //   Step 1: rewrite block-level closings as newlines so paragraph breaks
  //           survive the text extraction.
  //   Step 2: use a detached <div> so the browser's HTML parser does the
  //           entity decoding. textContent is XSS-safe — the parsed nodes
  //           never enter the live DOM.
  //   Step 3: normalize decoded &nbsp; back to plain space so wrap points
  //           exist at every word boundary, and cap blank-line runs at 2.
  const displayBody = isHtml
    ? (() => {
        // Strip <img> tags BEFORE feeding HTML into a detached <div> —
        // even on a never-attached element, modern browsers still try to
        // fetch img src on innerHTML assignment, which for Teams inline
        // images points to /graph.microsoft.com/.../hostedContents/.../$value
        // and 401s because the browser has no Graph token. Pre-stripping
        // makes the 401s go away and costs nothing visually because
        // textContent drops <img> content anyway.
        const noImages = body.replace(/<img[^>]*>/gi, '');
        // Teams tokenises every word of an @mention into its own <at>
        // tag, e.g. `<at>Gajraj</at>&nbsp;<at>Singh</at>&nbsp;<at>Rathore</at>`.
        // Merge contiguous runs (optionally separated by whitespace/&nbsp;)
        // so the feed reads `@Gajraj Singh Rathore` instead of three
        // separate `@\u2026` tokens.
        const mentionsMerged = noImages.replace(
          /(<at\b[^>]*>[^<]*<\/at>)(?:(?:\s|&nbsp;|&#160;)+<at\b[^>]*>[^<]*<\/at>)+/gi,
          (run: string) => {
            const parts: string[] = [];
            run.replace(/<at\b[^>]*>([^<]*)<\/at>/gi, (_m: string, inner: string) => {
              parts.push(inner);
              return '';
            });
            return `<at>${parts.join(' ')}</at>`;
          },
        );
        // Drop the <at> wrapper but prepend "@" so the mention shows up
        // inline in the extracted text.
        const withMentions = mentionsMerged.replace(
          /<at\b[^>]*>([^<]*)<\/at>/gi,
          (_m: string, name: string) => `@${name}`,
        );
        const withBreaks = withMentions
          .replace(/<br\s*\/?>/gi, '\n')
          .replace(/<\/(p|div|li|h[1-6]|blockquote|pre|tr)>/gi, '\n')
          .replace(/<\/(ul|ol|table)>/gi, '\n');
        const d = document.createElement('div');
        d.innerHTML = withBreaks;
        return (d.textContent || '')
          .replace(/\u00a0/g, ' ')
          .replace(/\n{3,}/g, '\n\n')
          .trim();
      })()
    : body;

  const renderableAttachments = rawAttachments.filter(isRenderableChatAttachment);

  return (
    <div className={`chat-item-row${selected ? ' selected' : ''}`} onClick={onSelect}>
      <input type="checkbox" checked={checked} onChange={() => {}} onClick={onCheck} />
      <div className="chat-item-avatar">{initials}</div>
      <div className="chat-item-body">
        <div className="chat-item-header">
          <span className="chat-item-sender">{sender}{senderEmail && senderEmail !== sender ? ` <${senderEmail}>` : ''}</span>
          {sentAt && (
            <span className="chat-item-time">
              {fmtLocal(sentAt, {
                month:'short', day:'numeric', year:'numeric',
                hour:'numeric', minute:'2-digit', hour12:true,
              })}
            </span>
          )}
        </div>
        {quotedRefs.length > 0 && (
          <div className="chat-item-quote-stack">
            {quotedRefs.map((q, i) => (
              <div key={i} className="chat-item-quote">
                {q.senderName && <span className="chat-item-quote-sender">{q.senderName}: </span>}
                <span className="chat-item-quote-preview">{q.preview || '(quoted message)'}</span>
              </div>
            ))}
          </div>
        )}
        {/* An empty bubble is indistinguishable from a rendering
            failure. 2026-08-11 (QA TMV-021): 9 of 200 messages sampled
            across the four largest threads come back with an empty
            body.content, no attachments, no quoted reference and no
            eventDetail — deleted/reaction-only/unsupported-content
            messages. They used to render as a bare non-breaking space.
            Their `name` is the SENDER's display name (not body text),
            so there is nothing to recover — say so explicitly. */}
        <div className="chat-item-text">
          {displayBody}
          {!displayBody && quotedRefs.length === 0 && renderableAttachments.length === 0 && !rawAttachments.some(isInlineCardAttachment) && (
            <span className="chat-item-empty">(no message content)</span>
          )}
        </div>
        <CardBoxes attachments={rawAttachments} />
        {renderableAttachments.length > 0 && (
          <ChatAttachmentChips
            key={JSON.stringify([item.snapshotId, item.id])}
            snapshotId={item.snapshotId}
            itemId={item.id}
            selected={selected}
            attachments={renderableAttachments}
            onSelect={onSelect}
          />
        )}
        {Array.isArray(raw.reactions) && raw.reactions.length > 0 && (
          <div className="chat-item-reactions">
            {(() => {
              // Graph's reactionType IS the emoji glyph (e.g. "👍", "❤️",
              // "😂") — earlier I mapped it through a word→emoji lookup
              // which silently fell back to "·" because the keys never
              // matched. Group by the glyph itself and show "emoji ×N"
              // with a tooltip listing the reactor names where we have
              // them (some entries arrive with displayName=null).
              const groups: Record<string, {
                count: number; names: string[]; reactionName: string;
              }> = {};
              for (const r of raw.reactions) {
                const glyph = String(r?.reactionType || '');
                if (!glyph) continue;
                const reactionName = String(r?.displayName || '');
                const n =
                  r?.user?.user?.displayName ||
                  r?.user?.application?.displayName ||
                  '';
                if (!groups[glyph]) {
                  groups[glyph] = { count: 0, names: [], reactionName };
                }
                groups[glyph].count += 1;
                if (n) groups[glyph].names.push(n);
              }
              return Object.entries(groups).map(([glyph, g]) => (
                <span
                  key={glyph}
                  className="chat-item-reaction-chip"
                  title={`${g.reactionName || ''}${g.reactionName ? ': ' : ''}${
                    g.names.join(', ') || `${g.count} reaction${g.count === 1 ? '' : 's'}`
                  }`}
                >
                  <span className="chat-item-reaction-glyph">{glyph}</span>
                  <span className="chat-item-reaction-count">{g.count}</span>
                </span>
              ));
            })()}
          </div>
        )}
      </div>
    </div>
  );
}

export function EmailItemRow({ item, selected, checked, onSelect, onCheck }: {
  item: RecoveryItem; selected: boolean; checked: boolean;
  onSelect: () => void; onCheck: (e: React.MouseEvent) => void;
}) {
  const raw = item.metadata?.raw || {};
  const from = raw.from?.emailAddress || {};
  // Archive items are opaque until enrichment stages them → no subject/sender
  // yet. Show the friendly kind + a pill: still "processing", or no preview.
  const archive = archiveState(item);
  const archiveUnread = archive === 'converting' || archive === 'failed';
  const sender = from.name || from.address || item.from
    || (archiveUnread ? 'Online Archive' : item.name) || '(Unknown)';
  const subject = raw.subject || item.subject || item.name
    || (archiveUnread ? 'Archived item' : '(No subject)');
  const preview = raw.bodyPreview || item.preview || '';
  const sentAt = raw.sentDateTime || raw.receivedDateTime || item.date;
  const dateStr = sentAt
    ? fmtLocalDate(sentAt, { month: 'short', day: 'numeric', year: 'numeric' })
    : '';

  return (
    <div className={`email-item-row${selected ? ' selected' : ''}`} onClick={onSelect}>
      <input type="checkbox" checked={checked} onChange={() => {}} onClick={onCheck} />
      <div className="email-item-body">
        <div className="email-item-top">
          <span className="email-item-sender">{sender}</span>
          <span className="email-item-date">{dateStr}</span>
        </div>
        <div className="email-item-subject">
          {subject}
          {archiveUnread && <ArchivePill failed={archive === 'failed'} />}
        </div>
        {preview && <div className="email-item-preview">{preview}</div>}
      </div>
    </div>
  );
}

// Small pill on archive rows whose opaque blob hasn't been staged into previewable
// JSON yet ("Processing"), or never can be ("No preview"). The item is fully backed
// up and restorable either way.
function ArchivePill({ failed }: { failed: boolean }) {
  return (
    <span
      className="archive-processing-pill"
      role="note"
      tabIndex={0}
      aria-label={failed ? 'No preview — this archived item is backed up and can be restored; it cannot be shown here'
        : 'Preview processing — this archived item is backed up; its preview is still being prepared'}
      data-tooltip={failed ? 'This archived item is backed up and can be restored; it cannot be shown here'
        : 'Backed up & restorable now — building a readable preview. It appears here by itself.'}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
           strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d={failed ? 'M8 12h8' : 'M12 7v5l3 2'} />
      </svg>
      {failed ? 'No preview' : 'Processing'}
    </span>
  );
}

// Detail-panel state for an archive item whose opaque MAPI blob hasn't been
// staged into readable JSON yet. Reassures that the data IS captured and
// restorable/exportable right now — only the in-browser preview is pending.
function ArchiveProcessingPreview({ item }: { item: RecoveryItem }) {
  const kind = item.metadata?.kind || 'Archived item';
  return (
    <div className="archive-processing-preview">
      <div className="archive-processing-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
             strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" />
        </svg>
      </div>
      <h3 className="archive-processing-title">Preparing preview</h3>
      <p className="archive-processing-body">
        This {kind.toLowerCase()} from the Online Archive is <strong>fully backed up</strong>.
        We&rsquo;re converting it into a readable preview in the background — this
        usually takes a moment. It then opens here by itself.
      </p>
      <p className="archive-processing-hint">
        You can <strong>restore</strong> or <strong>export</strong> it right now — those
        don&rsquo;t wait for the preview.
      </p>
    </div>
  );
}

function ArchiveNoPreview() {
  return (
    <div className="archive-processing-preview">
      <h3 className="archive-processing-title">No preview available</h3>
      <p className="archive-processing-body">
        This item from the Online Archive is fully backed up and can be restored. Its format
        cannot be shown here or exported as a mail.
      </p>
    </div>
  );
}

export function ItemPreview({ item }: { item: RecoveryItem }) {
  const type = item.itemType || '';

  // Mail / Teams / Calendar — existing rich previews
  if (type === 'EMAIL') return <EmailPreview item={item} />;
  if (type === 'TEAMS_CHAT_MESSAGE' || type === 'TEAMS_MESSAGE' || type === 'TEAMS_MESSAGE_REPLY')
    return <ChatPreview item={item} />;
  if (type === 'CALENDAR_EVENT') return <CalendarPreview item={item} />;
  if (type === 'USER_CONTACT' || type === 'CONTACT') return <ContactPreview item={item} />;

  // Exchange Online Archive — enriched items ARE Graph email JSON in
  // metadata.raw, so they render through the same EmailPreview as primary mail.
  // Un-enriched items show the processing state (backed up + restorable now);
  // 'failed' ones say that there is no preview.
  const archive = archiveState(item);
  if (archive === 'enriched') return <EmailPreview item={item} />;
  if (archive === 'failed') return <ArchiveNoPreview />;
  if (archive) return <ArchiveProcessingPreview item={item} />;

  // OneNote
  if (type === 'ONENOTE_PAGE' || type === 'ONENOTE_PAGE_CONTENT'
      || type === 'ONENOTE_SECTION' || type === 'ONENOTE_NOTEBOOK'
      || type === 'ONENOTE_RESOURCE')
    return <OneNotePagePreview item={item} />;

  // Planner
  if (type === 'PLANNER_PLAN' || type === 'PLANNER_TASK' || type === 'PLANNER_TASK_DETAILS')
    return <PlannerTaskPreview item={item} />;
  if (type === 'PLANNER_BUCKET')
    return <PlannerBucketPreview item={item} />;

  // Microsoft To Do
  if (type === 'TODO_LIST' || type === 'TODO_TASK'
      || type === 'TODO_TASK_CHECKLIST' || type === 'TODO_TASK_LINKED')
    return <TodoTaskPreview item={item} />;

  // Power Platform
  if (type === 'POWER_APP_DEFINITION' || type === 'POWER_APP_PACKAGE')
    return <PowerAppPreview item={item} />;
  if (type === 'POWER_FLOW_DEFINITION' || type === 'POWER_FLOW_PACKAGE' || type === 'POWER_FLOW_CONNECTIONS')
    return <PowerFlowPreview item={item} />;
  if (type === 'POWER_DLP_POLICY')
    return <PowerDlpPreview item={item} />;

  // Files (OneDrive / SharePoint)
  if (type === 'FILE' || type === 'ONEDRIVE_FILE' || type === 'SHAREPOINT_FILE'
      || type === 'SHAREPOINT_LIST_ITEM')
    return <FilePreview item={item} />;

  // Entra user + relationship sub-items (manager / direct report / group membership)
  if (type === 'USER_PROFILE' || type === 'ENTRA_USER_PROFILE'
      || type === 'USER_MANAGER' || type === 'USER_DIRECT_REPORT'
      || type === 'USER_GROUP_MEMBERSHIP')
    return <EntraUserRelationshipPreview item={item} />;

  // Anything else — formatted JSON beats the old empty-looking fallback.
  return <JsonPreview item={item} />;
}
