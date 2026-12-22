import type { AuditItem } from '../services/audit';
import { exportActions, recoveryActions } from '../services/recoveryActions';

export function AuditActor({ event, detailed = false }: { event: AuditItem; detailed?: boolean }) {
  const requester = event.actor === 'WORKER' && (
    Object.hasOwn(recoveryActions, event.operation) || Object.hasOwn(exportActions, event.operation)
  );
  const identity = event.actor_email || event.actorId;
  return <>
    <span className="actor-type">{event.actor}</span>
    {identity && <span className="actor-email" style={{ overflowWrap: 'anywhere' }}>
      {' '}{requester && 'Requested by '}{identity}
    </span>}
    {detailed && event.actor_email && event.actorId && <span style={{ display: "block", overflowWrap: 'anywhere' }}>
      {requester ? 'Requester ID' : 'Actor ID'} {event.actorId}
    </span>}
  </>;
}
