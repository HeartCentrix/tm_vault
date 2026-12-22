const messages: Record<string, string> = {
  AMBIGUOUS_CHAT_PATH: 'Several conversations have this name. Select a conversation and try again.',
  MULTI_THREAD_NOT_SUPPORTED_YET: 'Select messages from one conversation.',
  CHAT_NOT_IN_SNAPSHOT: 'This conversation is not present in the selected backup.',
  CHAT_ALIAS_MISMATCH: 'Refresh the backup view and select the conversation again.',
  AMBIGUOUS_CAPTURE_VERSIONS: 'These backups contain different conversation versions. Select one backup.',
  CHAT_IDENTITY_UNAVAILABLE: 'Some saved chat records cannot be linked safely. Contact support.',
  CHAT_CHILD_IDENTITY_UNAVAILABLE: 'Some saved attachments cannot be linked safely. Contact support.',
  CHAT_PRESENTATION_INTEGRITY_GAP: 'The saved conversation details need attention. Contact support.',
};

export async function chatScopeError(response: Response, fallback: string): Promise<Error> {
  const body = await response.json().catch(() => null);
  return new Error(messages[body?.detail?.error ?? body?.error] ?? `${fallback} (${response.status})`);
}

export function chatExportError(reason: unknown): string {
  if (typeof reason === 'object' && reason) {
    if ('status' in reason && reason.status === 429) return 'Too many exports. Try again in a minute.';
    if ('status' in reason && reason.status === 409) {
      const body = 'body' in reason ? reason.body : null;
      const detail = body && typeof body === 'object' && 'detail' in body ? body.detail : null;
      const sizeLimit = [body, detail].some(value => value && typeof value === 'object'
        && 'error' in value && value.error === 'SIZE_SOFT_CAP_EXCEEDED');
      return sizeLimit ? 'Export is larger than 20 GB. Narrow scope or contact admin.' : 'Size cap exceeded.';
    }
    if ('message' in reason && typeof reason.message === 'string') return reason.message;
  }
  return 'Export failed';
}
