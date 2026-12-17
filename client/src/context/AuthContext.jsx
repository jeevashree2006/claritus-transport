/**
 * Holds the signed-in user for the whole app.
 *   const { user, login, logout, isLoading } = useAuth();
 *
 * On page load, a stored token is checked with GET /auth/me so the user stays
 * signed in after a reload (and is signed out if the token is no longer valid).
 * Only a 401 signs out; if the server can't be reached the token is kept and a
 * "Can't reach the server" screen offers a retry.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Alert, Button } from '../components/ui-kit';
import { getErrorMessage } from '../services/api';
import { authService } from '../services/authService';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [isLoading, setIsLoading] = useState(() => authService.hasToken());
  const [checkError, setCheckError] = useState(''); // session check failed for a reason other than 401
  const [attempt, setAttempt] = useState(0); // bumped by "Try again"

  useEffect(() => {
    if (!authService.hasToken()) return undefined;

    let cancelled = false;
    setIsLoading(true);
    setCheckError('');
    authService
      .me()
      .then((currentUser) => {
        if (!cancelled) setUser(currentUser);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err?.response?.status === 401) {
          authService.logout();
          setUser(null);
        } else {
          // Network error, timeout or 5xx: keep the token so a retry can sign the user back in.
          setCheckError(getErrorMessage(err));
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const login = useCallback(async (username, password) => {
    const signedInUser = await authService.login(username, password);
    setUser(signedInUser);
    return signedInUser;
  }, []);

  const logout = useCallback(() => {
    authService.logout();
    setUser(null);
  }, []);

  const value = useMemo(
    () => ({ user, isLoading, isAuthenticated: Boolean(user), login, logout }),
    [user, isLoading, login, logout]
  );

  if (checkError && !user) {
    return (
      <div className="loader-screen">
        <div style={{ maxWidth: 420, display: 'grid', gap: 12, padding: 16 }}>
          <Alert tone="danger" title="Can’t reach the server">
            {checkError}
          </Alert>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button icon={RefreshCw} onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                authService.logout();
                setCheckError('');
              }}
            >
              Sign in again
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used inside <AuthProvider>.');
  }
  return context;
}
