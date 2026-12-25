export function LoadingState({ message }: { message: string }) {
  return (
    <div className="loading-container" role="status">
      <div className="spinner" aria-hidden="true" />
      <p>{message}</p>
    </div>
  );
}

interface CallbackProps {
  title: string;
  error: string | null;
  accent: string;
  backLabel: string;
  onBack: () => void;
}

export function CallbackStatus({ title, error, accent, backLabel, onBack }: CallbackProps) {
  return (
    <div className="auth-page">
      <div className="auth-card">
        <h1 className="auth-title" style={{ marginBottom: 24 }}>{title}</h1>
        {error ? (
          <div role="alert" style={{ color: '#dc2626', fontSize: 14 }}>
            <p>{error}</p>
            <button type="button" className="microsoft-btn" onClick={onBack} style={{ marginTop: 16 }}>
              {backLabel}
            </button>
          </div>
        ) : (
          <div role="status" aria-label={title} style={{ display: 'flex', justifyContent: 'center' }}>
            <div className="spinner-large" aria-hidden="true" style={{ borderTopColor: accent }} />
          </div>
        )}
      </div>
    </div>
  );
}

interface PaginationProps {
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  compact?: boolean;
  label: string;
}

export function Pagination({ page, totalPages, onPageChange, compact, label }: PaginationProps) {
  function button(direction: -1 | 1) {
    const previous = direction === -1;
    const text = previous ? 'Previous' : 'Next';
    return (
      <button
        type="button"
        aria-label={text + ' page'}
        className={compact ? 'pagination-btn' : undefined}
        disabled={previous ? page <= 1 : page >= totalPages}
        onClick={() => onPageChange(page + direction)}
      >
        {compact ? (
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="16" height="16">
            <polyline points={previous ? '15 18 9 12 15 6' : '9 18 15 12 9 6'} />
          </svg>
        ) : text}
      </button>
    );
  }
  return (
    <nav className="pagination" aria-label={label}>
      {button(-1)}
      <span className={compact ? 'pagination-page' : undefined} aria-live="polite">
        {compact ? `${page} / ${totalPages || 1}` : `Page ${page} of ${totalPages || 1}`}
      </span>
      {button(1)}
    </nav>
  );
}
