import { state } from '../state';

// Adds the session's CSRF token (`X-CSRF-Token`) to every same-origin unsafe API call, and
// defaults `credentials` to `same-origin`, so the dozens of existing `fetch` call sites in
// the app work unchanged in hosted mode. Local mode has no session/CSRF token and is a no-op.

const nativeFetch = typeof window !== 'undefined' && typeof window.fetch === 'function'
  ? window.fetch.bind(window)
  : null;

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function requestMethod(input: RequestInfo | URL, init?: RequestInit): string {
  if (init?.method) return init.method.toUpperCase();
  if (typeof input !== 'string' && !(input instanceof URL)) return input.method.toUpperCase();
  return 'GET';
}

if (nativeFetch) {
  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const method = requestMethod(input, init);
    const url = requestUrl(input);
    const origin = window.location.origin;
    const sameOrigin = url.startsWith('/') || url.startsWith(origin);
    let nextInit = init;
    if (sameOrigin && url.includes('/api/') && method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
      const csrf = state.hostedSession?.csrf;
      if (csrf) {
        const baseHeaders = nextInit?.headers ?? (typeof input !== 'string' && !(input instanceof URL) ? input.headers : undefined);
        const headers = new Headers(baseHeaders);
        if (!headers.has('X-CSRF-Token')) headers.set('X-CSRF-Token', csrf);
        nextInit = { ...nextInit, headers };
      }
    }
    if (sameOrigin && nextInit && nextInit.credentials === undefined) {
      nextInit = { ...nextInit, credentials: 'same-origin' };
    }
    return nativeFetch(input, nextInit);
  };
}
