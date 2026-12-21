import { it, expect } from 'vitest';
import { matchesText, matchesRecoveryRow } from './recoverySearch';

it('matches literal trimmed text in labels and numeric values only', () => {
  expect(matchesText(' A_B% ', 'x a_b%')).toBe(true);
  expect(matchesText('a_b%', 'axb')).toBe(false);
  expect(matchesText('20', 2026)).toBe(true);
  expect(matchesText('object', {})).toBe(false);
  expect(matchesText('', undefined)).toBe(true);
});

it('matches directory and message fields without searching unrelated metadata', () => {
  const row = { metadata: { raw: { mail: 'A@example.invalid', body: { content: 'Status update' }, hidden: 'private' } } };
  expect(matchesRecoveryRow('example', row)).toBe(true);
  expect(matchesRecoveryRow('UPDATE', row)).toBe(true);
  expect(matchesRecoveryRow('private', row)).toBe(false);
});
