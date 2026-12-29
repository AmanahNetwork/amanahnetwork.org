import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import api from '../api';

const LEGACY_SESSION_KEYS = [
  'transferGovAuth',
  'govAuth',
  'agentUserAuth',
  'userAuth',
  'dashboardAuth',
  'vaultUnlocked'
];

const LEGACY_LOCAL_KEYS = ['governanceKey', 'amanah_user'];

const clearLegacyAuthStorage = () => {
  try {
    LEGACY_SESSION_KEYS.forEach((k) => sessionStorage.removeItem(k));
    LEGACY_LOCAL_KEYS.forEach((k) => localStorage.removeItem(k));
  } catch {
    // Ignore storage access errors in restricted environments
  }
};

const AuthContext = createContext(
  /** @type {import('../types/domain').AuthContextValue | null} */ (null)
);

/** @param {{ children: import('react').ReactNode }} props */
export function AuthProvider({ children }) {
  const [user, setUser] = useState(
    /** @type {import('../types/domain').AuthUser | null} */ (null)
  );
  const [vaultUnlocked, setVaultUnlocked] = useState(false);
  const [gatePassed, setGatePassed] = useState(false);
  const [isCheckingSession, setIsCheckingSession] = useState(true);

  const clearClientState = useCallback(() => {
    clearLegacyAuthStorage();
    setUser(null);
    setVaultUnlocked(false);
    setGatePassed(false);
  }, []);

  const resetAuth = useCallback(() => {
    clearClientState();
  }, [clearClientState]);

  const endSession = useCallback(async () => {
    clearClientState();
    try {
      await api.post('/api/auth/logout');
    } catch {
      // Best-effort server revocation; client state is already cleared.
    }
  }, [clearClientState]);

  const refreshSession = useCallback(async () => {
    clearLegacyAuthStorage();
    try {
      const res = await api.get('/api/admin/check-access');
      if (res.data?.authorized) {
        setUser(res.data.user || null);
        setVaultUnlocked(res.data.user?.role === 'ADMIN');
        return true;
      }
      setUser(null);
      setVaultUnlocked(false);
      return false;
    } catch {
      setUser(null);
      setVaultUnlocked(false);
      return false;
    } finally {
      setIsCheckingSession(false);
    }
  }, []);

  const markGatePassed = useCallback(() => {
    clearLegacyAuthStorage();
    setGatePassed(true);
  }, []);

  const markVaultUnlocked = useCallback(
    /** @param {import('../types/domain').AuthUser | null} [unlockedUser] */
    (unlockedUser = null) => {
      clearLegacyAuthStorage();
      setVaultUnlocked(true);
      if (unlockedUser) setUser(unlockedUser);
    },
    []
  );

  const markLoggedIn = useCallback(
    /** @param {import('../types/domain').AuthUser | null} loggedInUser */
    (loggedInUser) => {
      clearLegacyAuthStorage();
      setUser(loggedInUser || null);
    },
    []
  );

  useEffect(() => {
    let active = true;
    clearLegacyAuthStorage();
    api
      .get('/api/admin/check-access')
      .then((res) => {
        if (!active) return;
        if (res.data?.authorized) {
          setUser(res.data.user || null);
          setVaultUnlocked(res.data.user?.role === 'ADMIN');
        } else {
          setUser(null);
          setVaultUnlocked(false);
        }
      })
      .catch(() => {
        if (!active) return;
        setUser(null);
        setVaultUnlocked(false);
      })
      .finally(() => {
        if (active) setIsCheckingSession(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const handleStepUpRequired = () => {
      setVaultUnlocked(false);
    };
    window.addEventListener('vault:step-up-required', handleStepUpRequired);
    return () => window.removeEventListener('vault:step-up-required', handleStepUpRequired);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: Boolean(user),
        vaultUnlocked,
        gatePassed,
        isCheckingSession,
        markGatePassed,
        markVaultUnlocked,
        markLoggedIn,
        resetAuth,
        endSession,
        refreshSession
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }
  return ctx;
}
