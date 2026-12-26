/** What can be shown of an Online Archive item. The server turns the stored item into a readable mail after the
 *  backup; 'failed' means it cannot read it. In every state the item is backed up and can be restored. */
export function archiveState(item: { itemType?: string; metadata?: { enrich_status?: string } | null }) {
  if (item.itemType !== 'ARCHIVE_ITEM') return null;
  const status = item.metadata?.enrich_status;
  return status === 'enriched' || status === 'failed' ? status : 'converting';
}
