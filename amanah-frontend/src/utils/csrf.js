const CSRF_COOKIE_NAME = 'csrf_token';
let inMemoryCsrfToken = '';
/** @type {Promise<string> | null} */
let inflightCsrfFetch = null;

/** @param {string} name */
function readCookie(name) {
  if (typeof document === 'undefined' || !document.cookie) return '';
  const target = `${name}=`;
  const parts = document.cookie.split(';');
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.startsWith(target)) {
      return decodeURIComponent(trimmed.slice(target.length));
    }
  }
  return '';
}

export function getCsrfToken() {
  return inMemoryCsrfToken || readCookie(CSRF_COOKIE_NAME) || '';
}

/** @param {string} token */
export function setCsrfToken(token) {
  if (typeof token === 'string' && /^[a-f0-9]{64}$/i.test(token.trim())) {
    inMemoryCsrfToken = token.trim();
  }
}

export function clearCsrfToken() {
  inMemoryCsrfToken = '';
}

export async function ensureCsrfToken(baseURL = '') {
  const existing = getCsrfToken();
  if (existing) return existing;

  if (!inflightCsrfFetch) {
    const url = `${String(baseURL || '').replace(/\/$/, '')}/api/csrf-token`;
    inflightCsrfFetch = fetch(url, {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' }
    })
      .then(async (res) => {
        if (!res.ok) return '';
        const headerToken = res.headers.get('x-csrf-token') || '';
        let bodyToken;
        try {
          const data = await res.json();
          bodyToken = data?.csrfToken || '';
        } catch {
          bodyToken = '';
        }
        const token = headerToken || bodyToken;
        setCsrfToken(token);
        return getCsrfToken();
      })
      .catch(() => '')
      .finally(() => {
        inflightCsrfFetch = null;
      });
  }

  return inflightCsrfFetch;
}
