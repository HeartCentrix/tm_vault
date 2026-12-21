// An override points at an already running test server.
const url = new URL(process.env.E2E_URL || 'http://127.0.0.1:5189');
if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
    url.pathname !== '/' || url.search || url.hash) {
  throw new Error('E2E_URL must be an HTTP(S) origin without credentials, path, query or fragment');
}
export const baseURL = url.origin;
