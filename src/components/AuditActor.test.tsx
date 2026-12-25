import { afterEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { getAudits, getAuditDetails, getRiskSignals } from '../services/audit';
import { AuditActor } from './AuditActor';

afterEach(() => vi.unstubAllGlobals());

it.each(['APPLICATION', 'USER', 'WORKER', 'UNKNOWN'])('keeps actor identity across audit and risk views for %s', async actor => {
  const raw = {
    id: 'event', actor_type: actor, actor_id: actor === 'UNKNOWN' ? null : 'actor-id',
    actor_email: ['USER', 'WORKER'].includes(actor) ? 'admin@example.invalid' : null,
    action: actor === 'WORKER' ? 'RESTORE_COMPLETED' : 'GRAPH_DIRECTORY',
    details: { actor_email: 'spoofed@example.invalid' },
  };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({ items: [raw] }))
    .mockResolvedValueOnce(Response.json(raw)).mockResolvedValueOnce(Response.json({ items: [raw] })));
  const audit = (await getAudits({ actorType: actor })).items[0];
  const detail = await getAuditDetails('event');
  const risk = (await getRiskSignals()).items[0];
  for (const event of [audit, detail, risk]) {
    const html = renderToStaticMarkup(<AuditActor event={event} detailed />);
    expect(html).toContain(actor);
    expect(html.includes('actor-id')).toBe(actor !== 'UNKNOWN');
    expect(html.includes('Requested by')).toBe(actor === 'WORKER');
    expect(html).not.toContain('spoofed');
  }
});
