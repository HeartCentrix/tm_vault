// Chat attachments that were never captured at backup time are written into an
// export as placeholders; the job result counts them. Payloads spell the field
// camelCase (job/SSE responses) or snake_case (activity rows, raw job result),
// and older backends omit it entirely, so read either and default to 0.
export function unavailableAttachmentCount(src: unknown): number {
  const o = (src ?? {}) as { unavailableAttachmentCount?: unknown; unavailable_attachment_count?: unknown };
  const n = Number(o.unavailableAttachmentCount ?? o.unavailable_attachment_count ?? 0);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

export function unavailableAttachmentNote(n: number): string | null {
  if (n <= 0) return null;
  return `Exported with ${n} unavailable attachment${n === 1 ? '' : 's'}: not captured at backup time`;
}
