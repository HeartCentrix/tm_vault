// Legacy workers used exception text as the code or message. Only display
// structured diagnostics from the status API or a current worker.
export function exportFailure(value: unknown, jobId: string): string {
  const failure = value as { code?: unknown; message?: unknown; nextStep?: unknown } | null;
  if (failure?.code === 'EXPORT_EXPIRED') return 'Export expired. Create a new export.';
  const reference = 'Job ' + jobId;
  if (typeof failure?.code === 'string' && /^[A-Z_]{2,40}$/.test(failure.code)
    && typeof failure.message === 'string' && failure.message.trim()
    && typeof failure.nextStep === 'string' && failure.nextStep.trim()) {
    return failure.message + '. ' + failure.nextStep + ' ' + reference;
  }
  return 'Export failed. Check Activity for details. ' + reference;
}
