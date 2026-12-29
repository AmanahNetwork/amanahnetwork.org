import { clearCsrfToken, ensureCsrfToken } from './csrf';

/** @type {Promise<void> | null} */
let logoutInFlight = null;

/**
 * @param {(path: string, opts?: { replace?: boolean }) => void} navigate
 * @param {{ onReset?: () => void }} [options]
 */
export async function logoutAndRedirect(navigate, { onReset } = {}) {
  if (logoutInFlight) return logoutInFlight;

  logoutInFlight = (async () => {
    try {
      const csrfToken = await ensureCsrfToken('');
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {})
        }
      });
    } catch {
      // Clear client state and redirect even if the network call fails
    } finally {
      clearCsrfToken();
      if (typeof onReset === 'function') {
        onReset();
      }
      navigate('/', { replace: true });
      logoutInFlight = null;
    }
  })();

  return logoutInFlight;
}
