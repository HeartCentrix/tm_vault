import { describe, expect, it } from 'vitest';
import { folderLabel } from './display';

// Recovery folder trees. The archive folder list counts items with no folder_path under path ""
// (snapshot-service /snapshots/folders: `item.folder_path or ""`), which rendered a nameless row (Adele, 13).
describe('folderLabel', () => {
  it('shows the leaf of a nested path', () => {
    expect(folderLabel('Inbox/Vendors-renewals 2026')).toBe('Vendors-renewals 2026');
    expect(folderLabel('/Inbox/Specs/')).toBe('Specs');
    expect(folderLabel('a//b')).toBe('b');
  });
  it('names items that have no folder instead of an empty row', () => {
    expect(folderLabel('')).toBe('(no folder)');
    expect(folderLabel('/')).toBe('(no folder)');
  });
});
