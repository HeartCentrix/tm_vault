/** A failed HTTP operation with a message suitable for a page banner. */
export class ApiError extends Error {
  readonly status: number;
  readonly retryAfter: string | null;

  constructor(response: Response, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = response.status;
    this.retryAfter = response.headers?.get('Retry-After') ?? null;
  }
}

function text(value: unknown): string {
  if (typeof value !== 'string' || /<\/?[a-z!][^>]*>/i.test(value)) return '';
  return value.trim().replace(/\s+/g, ' ').slice(0, 500);
}

function validationDetail(detail: unknown): string {
  if (!Array.isArray(detail)) return text(detail);
  const messages = [];
  for (const entry of detail) {
    const message = text(entry?.msg);
    if (!message) continue;
    const field = Array.isArray(entry.loc)
      ? entry.loc.map(text).filter((part: string) => part && part !== 'body').join('.')
      : '';
    messages.push(field ? `${field}: ${message}` : message);
    if (messages.length === 5) break;
  }
  return messages.join('; ').slice(0, 500);
}

export async function apiError(response: Response, fallback: string): Promise<ApiError> {
  // Only the client-facing fields of FastAPI errors belong in banners.
  // Never print validation inputs, server exceptions or proxy error pages.
  if (response.status >= 400 && response.status < 500) {
    try {
      const message = validationDetail((await response.json())?.detail);
      if (message) return new ApiError(response, message);
    } catch { /* An empty or non-JSON response still carries an HTTP status. */ }
  }
  return new ApiError(response, `${fallback}: ${response.status} ${text(response.statusText)}`.trim());
}
