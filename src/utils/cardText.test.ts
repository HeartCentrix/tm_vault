import { describe, expect, it } from 'vitest';
import cases from './cardText.cases.json';
import { cardText } from './cardText';

const adaptive = (content: unknown) => ({ contentType: 'application/vnd.microsoft.card.adaptive', content: JSON.stringify(content) });

// The same file is tests/fixtures/card_text.json of the backend: screen and export show the same text.
describe('cardText', () => {
  for (const c of cases) it(c.name, () => expect(cardText(c.attachment)).toEqual(c.expected));

  it('limits: a line, the number of lines, links, the depth and the whole card', () => {
    const long = cardText(adaptive({ body: [{ text: '\u{1F600}'.repeat(3000) }] }))!;
    expect([...long.lines[0]].length).toBe(2001);
    expect(long.lines[0].endsWith('\u{1F600}…')).toBe(true);
    const many = cardText(adaptive({ body: Array.from({ length: 500 }, (_, i) => ({ text: `t${i}` })),
      actions: Array.from({ length: 99 }, (_, i) => ({ title: `b${i}`, url: 'https://a.example' })) }))!;
    expect([many.lines.length, many.lines.at(-1), many.links.length]).toEqual([101, '…', 20]);
    let deep: object = { text: 'bottom' };
    for (let i = 0; i < 5000; i++) deep = { items: [deep] };
    expect(cardText({ contentType: 'application/vnd.microsoft.card.adaptive', content: deep })).toEqual({ lines: [], links: [] });
    expect(cardText(adaptive({ text: 'x'.repeat(300_000) }))).toEqual({ lines: [], links: [] });
  });
});
