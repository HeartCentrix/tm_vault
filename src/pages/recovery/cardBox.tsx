import { cardText } from '../../utils/cardText';

/** The cards of a chat message as plain text. React writes the text, so nothing in a card runs or loads. */
export function CardBoxes({ attachments }: { attachments: Array<{ contentType?: string | null; content?: unknown }> }) {
  return attachments.map((a, i) => {
    const card = cardText(a);
    return card && (
      <div key={i} className="chat-card" onClick={e => e.stopPropagation()}>
        <div className="chat-card-label">Card</div>
        {card.lines.map((line, n) => <div key={n} className="chat-card-line">{line}</div>)}
        {card.links.map((l, n) => (
          <div key={`link-${n}`} className="chat-card-line">
            {l.label && `[${l.label}] `}
            {l.url && <a href={l.url} target="_blank" rel="noopener noreferrer">{l.url}</a>}
          </div>
        ))}
      </div>
    );
  });
}
