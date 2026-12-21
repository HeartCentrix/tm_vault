export function matchesText(term: string, ...values: unknown[]): boolean {
  const query = term.trim().toLowerCase();
  return !query || values.some(value =>
    (typeof value === 'string' || typeof value === 'number') && String(value).toLowerCase().includes(query));
}

// Only inspect named display fields. Hidden metadata is not searchable.
export function matchesRecoveryRow(term: string, row: {
  name?: string; metadata?: { raw?: Record<string, unknown> };
}) {
  const raw = row.metadata?.raw;
  const body = raw?.body;
  const text = typeof body === 'object' && body && 'content' in body ? body.content : body;
  return matchesText(term, row.name, raw?.displayName, raw?.mail, raw?.userPrincipalName,
    raw?.subject, raw?.topic, raw?.activityDisplayName, raw?.bodyPreview, text);
}
