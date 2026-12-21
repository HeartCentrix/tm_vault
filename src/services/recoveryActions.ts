export const recoveryActions: Record<string, string> = {
  RESTORE_TRIGGERED: 'Restore requested',
  RESTORE_RUNNING: 'Restore started',
  RESTORE_COMPLETED: 'Restore completed',
  RESTORE_FAILED: 'Restore failed',
  RESTORE_CANCELLED: 'Restore cancelled',
  RESTORE_PROVIDER_FINISHED: 'Azure result after cancellation',
};

export const exportActions = {
  EXPORT_TRIGGERED: 'Export requested',
  EXPORT_RUNNING: 'Export preparation started',
  EXPORT_COMPLETED: 'Export prepared',
  EXPORT_FAILED: 'Export preparation failed',
  EXPORT_CANCELLED: 'Export cancelled',
  CHAT_EXPORT_START: 'Chat export requested',
  CHAT_EXPORT_RUNNING: 'Chat export preparation started',
  CHAT_EXPORT_COMPLETED: 'Chat export prepared',
  CHAT_EXPORT_FAILED: 'Chat export preparation failed',
  CHAT_EXPORT_CANCELLED: 'Chat export cancelled',
  CHAT_EXPORT_FORCE_DELETED: 'Chat export deleted',
};
