import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { ApiError, clearCredentials, getBaseUrl, getToken, setBaseUrl, setToken, verifyCredentials } from '../api/client';

interface AuthState {
  isLoading: boolean; // still checking stored credentials on launch
  isAuthenticated: boolean;
  login: (baseUrl: string, token: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [isLoading, setIsLoading] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);

  // On launch: if a base URL + token were already saved from a
  // previous session, re-verify them against the real server rather
  // than trusting their mere presence — a revoked user token or a
  // server that's since moved should send the person back to the
  // login screen, not into a channel list that will just fail on
  // every real request.
  useEffect(() => {
    (async () => {
      const [baseUrl, token] = await Promise.all([getBaseUrl(), getToken()]);
      if (baseUrl && token) {
        try {
          await verifyCredentials();
          setIsAuthenticated(true);
        } catch {
          setIsAuthenticated(false);
        }
      }
      setIsLoading(false);
    })();
  }, []);

  const login = useCallback(async (baseUrl: string, token: string) => {
    await setBaseUrl(baseUrl);
    await setToken(token);
    try {
      await verifyCredentials();
    } catch (e) {
      // Roll back the just-saved credentials — a failed login must
      // never leave a bad token sitting in SecureStore, which would
      // otherwise silently pass the "already saved" check on the next
      // app launch above and bounce the person straight back here.
      await clearCredentials();
      throw e;
    }
    setIsAuthenticated(true);
  }, []);

  const logout = useCallback(async () => {
    await clearCredentials();
    setIsAuthenticated(false);
  }, []);

  const value = useMemo(() => ({ isLoading, isAuthenticated, login, logout }), [isLoading, isAuthenticated, login, logout]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider.');
  return ctx;
}

export { ApiError };
