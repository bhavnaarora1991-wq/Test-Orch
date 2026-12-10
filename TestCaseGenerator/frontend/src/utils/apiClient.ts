// Use relative same-origin paths so Vite's /api proxy forwards cleanly to 127.0.0.1:3001
// (works identically from http://localhost:5173 and http://127.0.0.1:5173 with zero cross-site blocking)
export const API_BASE = '';

let cachedToken: string | null = null;
let inflightTokenPromise: Promise<string> | null = null;

/** Bootstrap per-session backend auth token (requires allowed localhost Origin/Referer) */
export async function ensureSessionToken(forceRefresh = false): Promise<string> {
  if (cachedToken && !forceRefresh) return cachedToken;
  if (inflightTokenPromise && !forceRefresh) return inflightTokenPromise;

  inflightTokenPromise = (async () => {
    const res = await fetch(`${API_BASE}/api/auth/session`, {
      method: 'GET',
      headers: { 'X-Requested-With': 'AITestOrchestrator' }
    });
    if (!res.ok) {
      throw new Error('Could not establish authenticated session with local backend.');
    }
    const data = await res.json();
    cachedToken = data.token || '';
    return cachedToken!;
  })();

  try {
    return await inflightTokenPromise;
  } finally {
    inflightTokenPromise = null;
  }
}

export function getCachedSessionToken(): string {
  return cachedToken || '';
}

/** Normalize any legacy absolute localhost:3001/127.0.0.1:3001 API URL to a clean relative /api path */
function toRelativeApiPath(pathOrUrl: string): string {
  const cleaned = pathOrUrl
    .replace(/^https?:\/\/(localhost|127\.0\.0\.1):3001/i, '');
  return cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
}

/** Authenticated fetch wrapper for local backend API calls with automatic 401 token refresh */
export async function apiFetch(pathOrUrl: string, init: RequestInit = {}): Promise<Response> {
  const url = `${API_BASE}${toRelativeApiPath(pathOrUrl)}`;

  const doRequest = async (token: string) => {
    const headers = new Headers(init.headers || {});
    headers.set('X-App-Token', token);
    headers.set('X-Requested-With', 'AITestOrchestrator');
    return fetch(url, { ...init, headers });
  };

  let token = await ensureSessionToken();
  let res = await doRequest(token);

  // If backend restarted and rotated its session token, refresh once and retry
  if (res.status === 401) {
    token = await ensureSessionToken(true);
    res = await doRequest(token);
  }
  return res;
}

/** Build a same-origin authenticated URL for local screenshot <img> tags (always uses latest token) */
export function getAuthorizedAssetUrl(relativePath?: string): string {
  if (!relativePath) return '';
  // Strip any stale origin and stale ?token=... query parameter before attaching the active token
  const withoutOrigin = toRelativeApiPath(relativePath);
  const [pathname, rawQuery] = withoutOrigin.split('?');
  const params = new URLSearchParams(rawQuery || '');
  params.delete('token');
  if (cachedToken) {
    params.set('token', cachedToken);
  }
  const qs = params.toString();
  return qs ? `${API_BASE}${pathname}?${qs}` : `${API_BASE}${pathname}`;
}

/** Neutralize CSV / Excel formula injection (DDE / spreadsheet formulas) */
export function sanitizeSpreadsheetCell(value: unknown): string {
  const str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}
