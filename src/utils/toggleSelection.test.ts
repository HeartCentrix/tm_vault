import { expect, it } from 'vitest';
import { toggleSelection } from './toggleSelection';

it('adds and removes a choice while preserving prior selections and insertion order', () => {
  const previous = new Set(['mail', 'contacts']);
  const added = toggleSelection(previous, 'calendar');
  const removed = toggleSelection(added, 'contacts');
  expect([...previous]).toEqual(['mail', 'contacts']);
  expect([...added]).toEqual(['mail', 'contacts', 'calendar']);
  expect([...removed]).toEqual(['mail', 'calendar']);
});
