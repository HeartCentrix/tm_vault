import { expect, it } from 'vitest';
import { backupTooltip } from './backupTooltip';

it('positions the tooltip using the measured chart size', () => {
  expect(backupTooltip(20, 0, 260, 70)).toEqual({ left: 32, top: 14 });
  expect(backupTooltip(250, 68, 260, 70)).toEqual({ left: 88, top: 2 });
  expect(backupTooltip(250, 68, 500, 70)).toEqual({ left: 262, top: 2 });
});

it('never positions a tooltip above or left of a short chart', () => {
  expect(backupTooltip(60, 20, 100, 40)).toEqual({ left: 0, top: 0 });
});
