import { API } from '../config/api';

// These JSON downloads are built entirely in the tab. Only the server can
// resolve the item's snapshot, resource, tenant and authenticated actor.
export async function auditVmDownload(itemId: string, handoff: () => Promise<void | 'PARTIAL' | 'SUCCESS'>) {
  const downloadId = crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)))
    .map(b => b.toString(16).padStart(2, '0')).join('');
  async function report(outcome: 'IN_PROGRESS' | 'SUCCESS' | 'PARTIAL' | 'FAILURE' | 'CANCELLED') {
    try {
      const response = await fetch(`${API.BASE_URL}/snapshot-items/${itemId}/download-audit`, {
        method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ downloadId, outcome }),
      });
      if (!response.ok) console.warn('VM download audit rejected', response.status);
    } catch {
      console.warn('VM download audit unavailable');
    }
  }
  await report('IN_PROGRESS');
  try {
    const result = await handoff();
    await report(result === 'PARTIAL' ? 'PARTIAL' : 'SUCCESS');
  } catch (error) {
    await report(error instanceof Error && error.name === 'AbortError' ? 'CANCELLED' : 'FAILURE');
    throw error;
  }
}
