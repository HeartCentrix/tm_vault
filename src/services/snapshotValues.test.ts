import { expect, it } from 'vitest';
import { chatExportError } from './chatErrors';
import { graphDueDate, tableValue } from './snapshotValues';

it('reads Planner timestamps and To Do date objects', () => {
  const date = '2026-01-02T03:04:05Z';
  expect(graphDueDate(date)).toBe(date);
  expect(graphDueDate({ dateTime: date })).toBe(date);
  expect(graphDueDate(undefined)).toBeUndefined();
});

it('reads the same database field in positional and legacy rows', () => {
  const fields = ['id', 'enabled', 'comment'];
  for (const row of [[23, false, null], { id: 23, enabled: false, comment: null }]) {
    expect(tableValue(row, fields, 'enabled')).toBe(false);
    expect(tableValue(row, fields, 'id')).toBe(23);
    expect(tableValue(row, fields, 'comment')).toBeNull();
    expect(tableValue(row, fields, 'missing')).toBeUndefined();
  }
});

it('distinguishes structured chat limits, HTTP throttling and unexpected failures', () => {
  const detail = { error: 'SIZE_SOFT_CAP_EXCEEDED' };
  for (const body of [detail, { detail }]) expect(chatExportError({ status: 409, body })).toContain('20 GB');
  expect(chatExportError({ status: 429 })).toContain('Too many');
  expect(chatExportError(new Error('Offline'))).toBe('Offline');
  expect(chatExportError(null)).toBe('Export failed');
});
