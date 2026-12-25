import { createContext, useEffect, useState } from 'react';

export const RecoverySearch = createContext('');

export function useRecoverySearch(scope: string) {
  const [state, setState] = useState({ scope, draft: '', applied: '', railOnly: false });
  // Drop both pending and applied terms before rendering a different scope.
  if (state.scope !== scope) setState({ scope, draft: '', applied: '', railOnly: false });
  const { draft, applied, railOnly } = state;
  useEffect(() => {
    if (draft.trim() === applied) return;
    const timer = setTimeout(() => {
      setState(prev => prev.scope === scope && prev.draft === draft
        ? { ...prev, applied: draft.trim() } : prev);
    }, 300);
    return () => clearTimeout(timer);
  }, [scope, draft, applied]);
  return {
    draft, applied,
    query: railOnly ? '' : applied,
    edit: (text: string) => setState(prev => ({ ...prev, draft: text, railOnly: false })),
    submit: () => setState(prev => ({ ...prev, applied: prev.draft.trim(), railOnly: false })),
    openConversation: () => setState(prev => ({ ...prev, railOnly: true })),
  };
}
