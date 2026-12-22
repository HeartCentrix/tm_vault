/** Microsoft returns codes in the fragment and admin consent in the query.
 * Read on demand so codes never need to live in React state. */
export function callbackParams(queryOnly = false): URLSearchParams {
  if (!queryOnly) {
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    if (fragment.has('code') || fragment.has('error')) return fragment;
  }
  return new URLSearchParams(window.location.search);
}

export function callbackError(flow: 'login' | 'azure' | 'power-bi' | 'consent', tenantId?: string | null) {
  const params = callbackParams(flow === 'consent');
  const error = params.get('error');
  if (error) {
    if (flow === 'login') return `Microsoft login error: ${error}`;
    const detail = flow === 'azure' ? error : params.get('error_description') || error;
    return flow === 'power-bi' ? `Power BI connection error: ${detail}` : `Connection error: ${detail}`;
  }
  if (flow === 'consent') {
    return params.get('tenant') && params.get('admin_consent') === 'True' ? ''
      : 'Admin consent was not granted or required parameters are missing.';
  }
  if (flow === 'power-bi' && !tenantId) return 'Missing tenant ID for Power BI onboarding.';
  if (params.get('code')) return '';
  return flow === 'power-bi' ? 'Missing authorization code from Power BI sign-in.'
    : 'Missing authorization code from Microsoft sign-in.';
}
