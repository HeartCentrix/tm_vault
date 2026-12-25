import type { GraphRecord, TableRow } from './snapshotTypes';

export function graphDueDate(value: GraphRecord['dueDateTime']) {
  return typeof value === 'string' ? value : value?.dateTime;
}

/** Positional rows use the original column order, even when columns are hidden. */
export function tableValue(row: TableRow, columns: readonly string[], name: string): unknown {
  if (Array.isArray(row)) return row[columns.indexOf(name)];
  return Object.hasOwn(row, name) ? row[name] : undefined;
}
