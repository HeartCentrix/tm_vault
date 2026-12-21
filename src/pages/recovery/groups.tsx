import React, { useState, useMemo, useEffectEvent, useEffect } from 'react';
import { RecoverySearch } from '../../hooks/useRecoverySearch';
import { type SnapshotItem } from '../../services/snapshot';
import { type GraphRecord } from '../../services/snapshotTypes';
import { parseAsUtc, fmtLocal } from '../../utils/datetime';
import { matchesRecoveryRow } from '../../utils/recoverySearch';
import { EmailItemRow, EmailPreview } from './previews';
import { sanitizeHtml, useSnapshotFiles, getInitials } from './shared';
import { type SiteSelection, SharePointView } from './sharePoint';

/**
 * Teams & Groups content view — 3 tabs:
 *   - Site            (SHAREPOINT_* items captured for the group's backing site)
 *   - Mail            (GROUP_MAILBOX_* items)
 *   - Team Channels   (TEAMS_CHANNEL_* / CHANNEL_MESSAGE items)
 *
 * Filters the latest snapshot's items by item_type prefix per tab.
 */
export type GroupTab = 'site' | 'mail' | 'channels' | 'members';

const GROUP_TAB_LABELS: Record<GroupTab, string> = {
  site: 'Site',
  mail: 'Mail',
  channels: 'Team Channels',
  members: 'Members',
};

function groupTabMatches(tab: GroupTab, itemType: string): boolean {
  const t = (itemType || '').toUpperCase();
  if (tab === 'site') return t.startsWith('SHAREPOINT_');
  if (tab === 'mail') return t.startsWith('GROUP_MAILBOX_');
  if (tab === 'channels') return t === 'TEAMS_MESSAGE' || t === 'TEAMS_MESSAGE_REPLY';
  if (tab === 'members') return t === 'GROUP_MEMBER' || t === 'GROUP_PROFILE';
  return false;
}

function sanitizeMessageHtml(raw?: GraphRecord): string {
  const html = raw?.body?.content ?? '';
  // Teams system events (meeting started/ended, members joined, chat
  // renamed, role updated, …) arrive with body "<systemEventMessage/>"
  // and from = null. Browsers drop the unknown tag, which leaves the
  // preview pane blank — users see empty messages for any folder that
  // happens to be mostly lifecycle events (e.g. a meeting chat). Render
  // a labeled placeholder derived from eventDetail.@odata.type instead.
  const isSystem =
    !raw?.from ||
    String(html).includes('<systemEventMessage/>') ||
    !!raw?.eventDetail;
  if (isSystem) {
    const label = String(raw?.eventDetail?.['@odata.type'] || '')
      .replace('#microsoft.graph.', '')
      .replace(/EventMessageDetail$/, '')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/^./, (c) => c.toUpperCase());
    return `<div class="sys-event-label">— ${label || 'System event'} —</div>`;
  }
  if (!html) return '';
  // Strip inline <img> tags (Teams embeds giant base64 images that make
  // the right pane unreadable) on the SOURCE, then sanitise as the final
  // transform so attacker-authored Teams HTML can't execute script in the
  // operator's session.
  return sanitizeHtml(String(html).replace(/<img[^>]*>/gi, '[image]'));
}

export function GroupTeamsView({
  resourceId, snapshots, selectedItems, onToggleItem, onSelectAll, siteSelection,
  activeTab: controlledTab, onTabChange,
}: {
  resourceId: string;
  snapshots: SnapshotItem[];
  selectedItems: Set<string>;
  onToggleItem: (id: string) => void;
  onSelectAll: (ids: string[], checked: boolean) => void;
  siteSelection?: SiteSelection;
  // Optional controlled-tab mode — parent can drive the active tab so
  // the Download / Recover modals can route by (resourceKind × tab).
  // Omitting both keeps the legacy internal-state behaviour.
  activeTab?: GroupTab;
  onTabChange?: (next: GroupTab) => void;
}) {
  const query = React.useContext(RecoverySearch);
  const [internalTab, setInternalTab] = useState<GroupTab>('site');
  const requestedTab = controlledTab ?? internalTab;
  const setActiveTab = (next: GroupTab) => {
    if (controlledTab === undefined) setInternalTab(next);
    onTabChange?.(next);
  };

  const latestSnapshot = useMemo(() => {
    return snapshots
      .filter(s => s.resourceId === resourceId && s.status === 'COMPLETED')
      .sort((a, b) => {
        const ta = parseAsUtc(a.createdAt)?.getTime() ?? 0;
        const tb = parseAsUtc(b.createdAt)?.getTime() ?? 0;
        return tb - ta;
      })[0] || null;
  }, [snapshots, resourceId]);

  const { items, loading } = useSnapshotFiles(latestSnapshot?.id);

  // Counts per tab for the tab header badges. For Mail we only count
  // actual posts (GROUP_MAILBOX_POST) — threads are folder containers,
  // not discrete mail items, so including them inflates the badge. For
  // Channels we count only top-level messages, not replies.
  const tabCounts = useMemo(() => ({
    site: items.filter(i => groupTabMatches('site', i.itemType)).length,
    mail: items.filter(i => (i.itemType || '').toUpperCase() === 'GROUP_MAILBOX_POST').length,
    channels: items.filter(i => (i.itemType || '').toUpperCase() === 'TEAMS_MESSAGE').length,
    members: items.filter(i => (i.itemType || '').toUpperCase() === 'GROUP_MEMBER').length,
  }), [items]);

  // Only offer surfaces the group actually has backed-up content for.
  // A plain security group (has_team=false, mail_enabled=false) holds
  // only GROUP_PROFILE + GROUP_MEMBER items — rendering Site / Mail /
  // Team Channels for it made it look like a SharePoint site with no
  // members (2026-07-14, Tanium - Software - Adobe Acrobat). Fall back
  // to the legacy trio when nothing has loaded yet (or truly empty).
  const visibleTabs = useMemo<GroupTab[]>(() => {
    const withContent = (['site', 'mail', 'channels', 'members'] as GroupTab[])
      .filter(t => tabCounts[t] > 0);
    return withContent.length ? withContent : (['site', 'mail', 'channels'] as GroupTab[]);
  }, [tabCounts]);
  const activeTab = loading || visibleTabs.includes(requestedTab) ? requestedTab : visibleTabs[0];
  const publishTab = useEffectEvent((tab: GroupTab) => onTabChange?.(tab));
  useEffect(() => {
    if (requestedTab !== activeTab) publishTab(activeTab);
  }, [requestedTab, activeTab]);

  const visibleItems = useMemo(
    () => items.filter(i => groupTabMatches(activeTab, i.itemType)),
    [items, activeTab],
  );

  const allChecked = visibleItems.length > 0 && visibleItems.every(i => selectedItems.has(i.id));

  // ------ Mail: same layout as users' mail view ------
  // Left: threads as "folders". Middle: posts under selected thread as
  // EmailItemRow rows. Right: EmailPreview for selected post.
  const mailThreads = useMemo(
    () => items.filter(i => (i.itemType || '').toUpperCase() === 'GROUP_MAILBOX_THREAD'),
    [items],
  );
  const mailPosts = useMemo(
    () => items.filter(i => (i.itemType || '').toUpperCase() === 'GROUP_MAILBOX_POST'),
    [items],
  );
  const [threadChoice, setSelectedThreadId] = useState<string | null>(null);
  const selectedThreadId = mailThreads.find(t => t.externalId === threadChoice)?.externalId ?? mailThreads[0]?.externalId;

  const postsInThread = useMemo(() => {
    if (!selectedThreadId) return [];
    return mailPosts
      .filter(p => (p.metadata?.threadId || '') === selectedThreadId && matchesRecoveryRow(query, p))
      .sort((a, b) => {
        const ta = parseAsUtc(a.metadata?.raw?.receivedDateTime || a.metadata?.raw?.sentDateTime || a.createdAt)?.getTime() ?? 0;
        const tb = parseAsUtc(b.metadata?.raw?.receivedDateTime || b.metadata?.raw?.sentDateTime || b.createdAt)?.getTime() ?? 0;
        return tb - ta;
      });
  }, [mailPosts, selectedThreadId, query]);

  const [postChoice, setSelectedPostId] = useState<string | null>(null);
  const selectedPostId = postsInThread.some(p => p.id === postChoice) ? postChoice : postsInThread[0]?.id;
  const selectedPost = useMemo(
    () => postsInThread.find(p => p.id === selectedPostId) || null,
    [postsInThread, selectedPostId],
  );
  // Inject snapshotId onto the item so EmailPreview's attachment lookup works.
  const selectedPostForPreview = useMemo(
    () => selectedPost && latestSnapshot ? { ...selectedPost, snapshotId: latestSnapshot.id } : null,
    [selectedPost, latestSnapshot],
  );

  // ------ Channels (left=channels, middle=messages, right=replies) ------
  const channelMessages = useMemo(
    () => items.filter(i => (i.itemType || '').toUpperCase() === 'TEAMS_MESSAGE'),
    [items],
  );
  const channelReplies = useMemo(
    () => items.filter(i => (i.itemType || '').toUpperCase() === 'TEAMS_MESSAGE_REPLY'),
    [items],
  );
  const channels = useMemo(() => {
    const names = new Set<string>();
    // Prefer TEAMS_CHANNEL_INFO rows (they're always persisted, even when
    // /messages is blocked by protected-API permissions).
    for (const it of items) {
      if ((it.itemType || '').toUpperCase() === 'TEAMS_CHANNEL_INFO') {
        const n = it.metadata?.channelName || it.name;
        if (n) names.add(n);
      }
    }
    // Fallback: derive from captured messages if channel-info rows are
    // missing (older snapshots).
    for (const m of channelMessages) {
      const n = m.metadata?.channelName || (m.folderPath || '').split('/').pop();
      if (n) names.add(n);
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [items, channelMessages]);
  const [channelChoice, setSelectedChannel] = useState<string | null>(null);
  const [messageChoice, setSelectedMessageId] = useState<string | null>(null);
  const selectedChannel = channelChoice && channels.includes(channelChoice) ? channelChoice : channels[0];

  const messagesInChannel = useMemo(() => {
    if (!selectedChannel) return [];
    return channelMessages
      .filter(m => matchesRecoveryRow(query, m) && (m.metadata?.channelName || (m.folderPath || '').split('/').pop()) === selectedChannel)
      .sort((a, b) => {
        const ta = parseAsUtc(a.metadata?.raw?.createdDateTime || a.createdAt)?.getTime() ?? 0;
        const tb = parseAsUtc(b.metadata?.raw?.createdDateTime || b.createdAt)?.getTime() ?? 0;
        return tb - ta;
      });
  }, [channelMessages, selectedChannel, query]);

  const selectedMessageId = messagesInChannel.some(m => m.id === messageChoice) ? messageChoice : messagesInChannel[0]?.id;

  const selectedMessage = useMemo(
    () => messagesInChannel.find(m => m.id === selectedMessageId) || null,
    [messagesInChannel, selectedMessageId],
  );

  const repliesForSelected = useMemo(() => {
    if (!selectedMessage) return [];
    const parentId = selectedMessage.externalId || selectedMessage.metadata?.raw?.id;
    return channelReplies
      .filter(r => {
        // Graph replies carry a replyToId pointing at the parent message.
        const replyTo = r.metadata?.raw?.replyToId || r.metadata?.raw?.parentMessageId;
        return replyTo === parentId;
      })
      .sort((a, b) => {
        const ta = parseAsUtc(a.metadata?.raw?.createdDateTime || a.createdAt)?.getTime() ?? 0;
        const tb = parseAsUtc(b.metadata?.raw?.createdDateTime || b.createdAt)?.getTime() ?? 0;
        return ta - tb;
      });
  }, [channelReplies, selectedMessage]);

  function renderGroupTab() {
    function renderGroupChannels() {
      return <div className="three-panel-layout">
        <div className="panel-left">
          <div className="folder-tree-header">Channels</div>
          {channels.length === 0 ? (
            <div className="folder-tree-empty">No channels captured.</div>
          ) : (
            <div className="folder-tree">
              {channels.map(name => (
                <button
                  key={name}
                  className={`folder-tree-item${selectedChannel === name ? ' selected' : ''}`}
                  onClick={() => { setSelectedChannel(name); setSelectedMessageId(null); }}
                >
                  <span className="folder-tree-name">{name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="panel-middle">
          {loading ? (
            <div className="loading-container"><div className="spinner" /><p>Loading messages...</p></div>
          ) : messagesInChannel.length === 0 ? (
            <div className="pbi-empty"><p>{query ? 'No matching messages in this channel.' : 'No messages in this channel.'}</p></div>
          ) : (
            <div className="items-list">
              {messagesInChannel.map((m) => {
                const raw = m.metadata?.raw || {};
                const when = raw.createdDateTime || m.createdAt;
                // Teams system events (member added, role updated, meeting
                // started, channel renamed, …) arrive with from: null and
                // body "<systemEventMessage/>". Render them as labeled
                // system rows instead of "Unknown".
                const isSystem =
                  !raw.from ||
                  String(raw.body?.content || '').includes('<systemEventMessage/>') ||
                  !!raw.eventDetail;
                const sysLabel = String(raw.eventDetail?.['@odata.type'] || '')
                  .replace('#microsoft.graph.', '')
                  .replace(/EventMessageDetail$/, '')
                  .replace(/([a-z])([A-Z])/g, '$1 $2')
                  .replace(/^./, (c) => c.toUpperCase());
                const author =
                  raw.from?.user?.displayName ||
                  raw.from?.application?.displayName ||
                  (isSystem ? 'System event' : 'Unknown');
                const preview = isSystem
                  ? (sysLabel || 'System event')
                  : String(raw.body?.content || '').replace(/<[^>]+>/g, '').slice(0, 140);
                return (
                  <div
                    key={m.id}
                    className={`item-row${selectedMessageId === m.id ? ' selected' : ''}`}
                    onClick={() => setSelectedMessageId(m.id)}
                  >
                    <div className="item-row-check" onClick={e => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={selectedItems.has(m.id)}
                        onChange={() => onToggleItem(m.id)}
                      />
                    </div>
                    <div className="item-row-body">
                      <div className="item-row-title">{author}</div>
                      <div className="item-row-meta">
                        {when ? fmtLocal(when, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''}
                      </div>
                      <div className="item-row-preview">{preview}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <div className="panel-right">
          {selectedMessage ? (
            <div className="chat-preview">
              {/* Parent chat on top */}
              <div className="chat-preview-parent">
                <div className="chat-preview-header">
                  <strong>{selectedMessage.metadata?.raw?.from?.user?.displayName || selectedMessage.metadata?.raw?.from?.application?.displayName || 'Unknown'}</strong>
                  <span className="chat-preview-date">
                    {fmtLocal(selectedMessage.metadata?.raw?.createdDateTime || selectedMessage.createdAt, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}
                  </span>
                </div>
                <div
                  className="chat-preview-body"
                  dangerouslySetInnerHTML={{ __html: sanitizeMessageHtml(selectedMessage.metadata?.raw) }}
                />
              </div>
              {/* Replies below */}
              {repliesForSelected.length > 0 ? (
                <div className="chat-preview-replies">
                  <div className="chat-preview-replies-header">
                    {repliesForSelected.length} {repliesForSelected.length === 1 ? 'reply' : 'replies'}
                  </div>
                  {repliesForSelected.map((r) => (
                    <div key={r.id} className="chat-preview-reply">
                      <div className="chat-preview-header">
                        <strong>{r.metadata?.raw?.from?.user?.displayName || r.metadata?.raw?.from?.application?.displayName || 'Unknown'}</strong>
                        <span className="chat-preview-date">
                          {fmtLocal(r.metadata?.raw?.createdDateTime || r.createdAt, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                        </span>
                      </div>
                      <div
                        className="chat-preview-body"
                        dangerouslySetInnerHTML={{ __html: sanitizeMessageHtml(r.metadata?.raw) }}
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="chat-preview-noreplies">No replies on this chat.</div>
              )}
            </div>
          ) : (
            <div className="pbi-empty"><p>Select a message to see replies.</p></div>
          )}
        </div>
      </div>;
    }

    if (activeTab === 'members') {
      return (
        /* Group membership — profile + members captured as
           GROUP_PROFILE / GROUP_MEMBER snapshot items. View-only:
           members restore as part of the group object, not as
           individually recoverable items. */
        <div className="three-panel-layout">
          <div className="panel-middle" style={{ flex: 1 }}>
            <div className="item-list-header">
              <span>
                {tabCounts.members.toLocaleString()} member{tabCounts.members === 1 ? '' : 's'} backed up
              </span>
            </div>
            <div className="item-list">
              {items
                .filter(i => (i.itemType || '').toUpperCase() === 'GROUP_MEMBER' && matchesRecoveryRow(query, i))
                .map(m => {
                  const raw = m.metadata?.raw || {};
                  const display = m.name || raw.displayName || '(unknown)';
                  const sub = [raw.mail || raw.userPrincipalName, raw.jobTitle]
                    .filter(Boolean).join(' — ');
                  return (
                    <div
                      key={m.id}
                      style={{
                        display: 'flex', gap: 12, alignItems: 'center',
                        padding: '10px 14px',
                        borderBottom: '1px solid rgba(128,128,128,0.15)',
                      }}
                    >
                      <div className="resource-avatar-sm">{getInitials(display)}</div>
                      <div>
                        <div style={{ fontWeight: 600 }}>{display}</div>
                        {sub && <div style={{ fontSize: 12, opacity: 0.7 }}>{sub}</div>}
                      </div>
                    </div>
                  );
                })}
              {tabCounts.members === 0 && (
                <div className="folder-empty"><p>No members captured</p></div>
              )}
            </div>
          </div>
        </div>
      );
    }
    if (activeTab === 'site') {
      return (
        <div className="three-panel-layout od-layout-mode">
          <SharePointView
            resourceId={resourceId}
            snapshots={snapshots}
            selectedItems={selectedItems}
            onToggleItem={onToggleItem}
            onSelectAll={onSelectAll}
            siteSelection={siteSelection}
          />
        </div>
      );
    }
    if (activeTab === 'mail') {
      return renderGroupMail();
    }
    function renderGroupMail() {
      return (
        /* Three-panel layout — structurally identical to the users' mail
           view. Left: folder list (thread topics). Middle: header +
           EmailItemRow list. Right: EmailPreview (or empty state).
           Uses the same .folder-list / .folder-item / .item-list-header
           / .item-list / .panel-right / .empty-preview classes so the
           styling matches 1:1. */
        <div className="three-panel-layout">
          <div className="panel-left">
            <div className="folder-list">
              {mailThreads.length === 0 ? (
                <div className="folder-empty"><p>No threads found</p></div>
              ) : (
                mailThreads.map(th => {
                  const topic = th.metadata?.raw?.topic || th.name || '(no subject)';
                  const postCount = mailPosts.filter(p => (p.metadata?.threadId || '') === th.externalId).length;
                  return (
                    <button
                      key={th.externalId}
                      className={`folder-item ${selectedThreadId === th.externalId ? 'active' : ''}`}
                      onClick={() => { setSelectedThreadId(th.externalId); setSelectedPostId(null); }}
                      title={topic}
                    >
                      <span className="folder-name">{topic}</span>
                      {postCount > 0 && <span className="folder-count">{postCount}</span>}
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <div className="panel-middle">
            <div className="item-list-header">
              <label className="select-all-wrap" title="Select all">
                <input
                  type="checkbox"
                  checked={postsInThread.length > 0 && postsInThread.every(p => selectedItems.has(p.id))}
                  onChange={e => {
                    if (e.target.checked) onSelectAll(postsInThread.map(p => p.id), true);
                    else onSelectAll(postsInThread.map(p => p.id), false);
                  }}
                />
              </label>
              <span className="item-count">
                {selectedItems.size > 0
                  ? `${selectedItems.size} / ${postsInThread.length} selected`
                  : postsInThread.length === 0
                    ? 'No items'
                    : `Showing ${postsInThread.length} of ${postsInThread.length}`}
              </span>
            </div>
            <div className="item-list">
              {loading ? (
                <div className="loading-container"><div className="spinner" /><p>Loading items...</p></div>
              ) : !latestSnapshot ? (
                <div className="empty-state"><p>No completed backup for this resource yet.</p></div>
              ) : postsInThread.length === 0 ? (
                <div className="empty-state"><p>No items found</p></div>
              ) : (
                postsInThread.map((p) => (
                  <EmailItemRow
                    key={p.id}
                    item={p}
                    selected={selectedPostId === p.id}
                    checked={selectedItems.has(p.id)}
                    onSelect={() => setSelectedPostId(p.id)}
                    onCheck={(e) => { e.stopPropagation(); onToggleItem(p.id); }}
                  />
                ))
              )}
            </div>
          </div>

          <div className="panel-right">
            {selectedPostForPreview
              ? <EmailPreview item={selectedPostForPreview} />
              : <div className="empty-preview"><p>Select an item to preview</p></div>
            }
          </div>
        </div>
      );
    }

    return renderGroupChannels();
  }

  return (
    <>
      <div className="content-type-tabs">
        {visibleTabs.map(tab => {
          const count = tabCounts[tab];
          return (
            <button
              key={tab}
              className={`content-tab ${activeTab === tab ? 'active' : ''}${count ? '' : ' content-tab-empty'}`}
              onClick={() => setActiveTab(tab)}
            >
              {GROUP_TAB_LABELS[tab]}
              {count > 0 && <span className="content-tab-count">{count.toLocaleString()}</span>}
            </button>
          );
        })}
      </div>

      {renderGroupTab()}
    </>
  );
  // allChecked is no longer used directly at component root — kept for
  // future per-tab "select all" wiring. Suppress the unused-var warning
  // by exporting it from a noop closure.
  void allChecked;
}
