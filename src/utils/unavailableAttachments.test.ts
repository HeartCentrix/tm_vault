import { describe, expect, it } from 'vitest';
import { unavailableAttachmentCount, unavailableAttachmentNote } from './unavailableAttachments';

describe('unavailable attachment count', () => {
  it('reads either spelling and treats absent or junk as 0', () => {
    expect(unavailableAttachmentCount({ unavailableAttachmentCount: 3 })).toBe(3);
    expect(unavailableAttachmentCount({ unavailable_attachment_count: 2 })).toBe(2);
    expect(unavailableAttachmentCount({})).toBe(0);
    expect(unavailableAttachmentCount(null)).toBe(0);
    expect(unavailableAttachmentCount({ unavailable_attachment_count: 'x' })).toBe(0);
    expect(unavailableAttachmentCount({ unavailable_attachment_count: -1 })).toBe(0);
  });

  it('words the note only when something was not captured', () => {
    expect(unavailableAttachmentNote(0)).toBeNull();
    expect(unavailableAttachmentNote(1)).toBe('Exported with 1 unavailable attachment: not captured at backup time');
    expect(unavailableAttachmentNote(3)).toBe('Exported with 3 unavailable attachments: not captured at backup time');
  });
});
