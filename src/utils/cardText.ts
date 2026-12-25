// The readable text of a card in a chat message. Cards are written by strangers: only text leaves this module,
// and addresses only when they are https. The export has the same code in Python
// (chat-export-worker/render/card_text.py) and the same examples (cardText.cases.json): change both.

export interface CardText {
  lines: string[];
  /** Buttons; url is '' when the button opens nothing on the web. */
  links: Array<{ label: string; url: string }>;
}

const CARD = /^application\/vnd\.microsoft\.(teams\.)?card\./;
const MAX_CONTENT = 200_000, MAX_LINES = 100, MAX_LINE = 2000, MAX_LINKS = 20, MAX_DEPTH = 20;
const TEXTS = ['title', 'subtitle', 'displayName', 'jobTitle', 'upn', 'activityTitle', 'activitySubtitle', 'activityText', 'text', 'altText'];
const CHILDREN = ['sections', 'body', 'items', 'columns', 'rows', 'cells', 'card'];
const BUTTONS = ['buttons', 'actions', 'potentialAction'];
const ENTITIES: Record<string, string> = { nbsp: ' ', lt: '<', gt: '>', quot: '"', '#39': "'", amp: '&' };

type Node = Record<string, unknown>;
const isNode = (v: unknown): v is Node => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function clean(value: unknown): string {
  if (typeof value !== 'string' && !(typeof value === 'number' && Number.isSafeInteger(value))) return '';
  const text = String(value)
    .replace(/\r\n?/g, '\n')
    .replace(/[^\P{Cc}\n\t]|[\u202a-\u202e\u2066-\u2069]/gu, '') // control and direction characters
    .replace(/\p{Cs}/gu, '\ufffd') // half a character
    .replace(/<(br|\/p|\/div|\/li)\b[^<>]*>/gi, '\n')
    .replace(/<\/?[a-z][^<>]*>/gi, '')
    .replace(/&(nbsp|lt|gt|quot|#39|amp);/g, (_, name: string) => ENTITIES[name])
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^[ \n]+|[ \n]+$/g, '');
  const letters = Array.from(text.slice(0, MAX_LINE * 2 + 2));
  return letters.length > MAX_LINE ? letters.slice(0, MAX_LINE).join('') + '…' : text;
}

// Plain ASCII, so that what is shown is where it goes.
const https = (v: unknown) => (typeof v === 'string' && v.length <= 2048
  && /^https:\/\/[^/?#]/i.test(v) && /^[!#-&(-;=?-[\]-~]+$/.test(v) ? v : '');

/** null: not a card (or a Loop card, which is a file). A card nobody can read has no lines and no links. */
export function cardText(attachment: { contentType?: string | null; content?: unknown } | null | undefined): CardText | null {
  const type = String(attachment?.contentType ?? '').trim().toLowerCase();
  if (!CARD.test(type) || type.endsWith('.fluidembedcard')) return null;
  const out: CardText = { lines: [], links: [] };
  let card = attachment!.content;
  if (typeof card === 'string') {
    if (card.length > MAX_CONTENT) return out;
    try { card = JSON.parse(card); } catch { return out; }
  }
  const add = (value: unknown) => {
    const line = clean(value);
    if (line && out.lines.length <= MAX_LINES) out.lines.push(out.lines.length === MAX_LINES ? '…' : line);
  };
  const walk = (node: unknown, depth: number) => {
    if (!isNode(node) || depth > MAX_DEPTH) return;
    for (const key of TEXTS) add(node[key]);
    if (!clean(node.title)) add(node.summary);
    add(list(node.inlines).map(i => (isNode(i) ? i.text : i)).filter(i => typeof i === 'string').join(''));
    for (const fact of list(node.facts)) {
      if (!isNode(fact)) continue;
      const parts = [clean(fact.title ?? fact.name ?? fact.key), clean(fact.value)].filter(Boolean);
      add(parts.join(': '));
    }
    for (const key of CHILDREN) for (const child of Array.isArray(node[key]) ? node[key] : [node[key]]) walk(child, depth + 1);
    for (const key of BUTTONS) {
      for (const b of list(node[key])) {
        if (!isNode(b)) continue;
        const target = list(b.targets).find(isNode);
        const link = { label: clean(b.title ?? b.name), url: https(b.url ?? target?.uri ?? b.value) };
        if ((link.label || link.url) && out.links.length < MAX_LINKS) out.links.push(link);
        walk(b.card, depth + 1);
      }
    }
  };
  walk(card, 0);
  return out;
}
