import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import * as api from '../api/client';
import { idleExpired, LAST_ACTIVITY_KEY, SIGNED_OUT_KEY } from './sessionActivity';

type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';

interface AuthContextValue {
  accessToken: string | null;
  status: AuthStatus;
  login: (username: string, password: string) => Promise<string | null>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [accessTokenExpiresAt, setAccessTokenExpiresAt] = useState<string | null>(null);
  const [status, setStatus] = useState<AuthStatus>('loading');
  const tokenRef = useRef<string | null>(null);
  const authGeneration = useRef(0);

  const signOut = useCallback(async () => {
    // Invalidate any refresh already in flight before changing the visible state.
    authGeneration.current++;
    const token = tokenRef.current;
    tokenRef.current = null;
    window.localStorage.removeItem(LAST_ACTIVITY_KEY);
    window.localStorage.setItem(SIGNED_OUT_KEY, '1');
    setAccessToken(null);
    setAccessTokenExpiresAt(null);
    setStatus('unauthenticated');
    queryClient.clear();
    try {
      // The cookie must be cleared even when the in-memory access token is gone.
      await api.logout(token);
    } catch {
      // Local sign-out is immediate even if the server is temporarily unavailable.
    }
  }, [queryClient]);

  useEffect(() => {
    if (window.localStorage.getItem(SIGNED_OUT_KEY) === '1') {
      void signOut();
      return;
    }
    const lastActivity = window.localStorage.getItem(LAST_ACTIVITY_KEY);
    if (idleExpired(lastActivity)) {
      void signOut();
      return;
    }
    // A refresh cookie created before the idle timer was introduced can start here.
    if (lastActivity === null) window.localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));

    const generation = authGeneration.current;
    api.refresh().then((token) => {
      if (generation !== authGeneration.current) return;
      if (idleExpired(window.localStorage.getItem(LAST_ACTIVITY_KEY))) {
        void signOut();
        return;
      }
      tokenRef.current = token.accessToken ?? null;
      setAccessToken(tokenRef.current);
      setAccessTokenExpiresAt(token.accessTokenExpiresAt ?? null);
      setStatus(tokenRef.current ? 'authenticated' : 'unauthenticated');
    }).catch(() => {
      if (generation !== authGeneration.current) return;
      window.localStorage.removeItem(LAST_ACTIVITY_KEY);
      setStatus('unauthenticated');
    });
  }, [signOut]);

  const renewAccessToken = useCallback(async (): Promise<string | null> => {
    if (idleExpired(window.localStorage.getItem(LAST_ACTIVITY_KEY))) {
      void signOut();
      return null;
    }
    const generation = authGeneration.current;
    try {
      const token = await api.refresh();
      if (generation !== authGeneration.current) return null;
      if (idleExpired(window.localStorage.getItem(LAST_ACTIVITY_KEY))) {
        void signOut();
        return null;
      }
      tokenRef.current = token.accessToken ?? null;
      setAccessToken(tokenRef.current);
      setAccessTokenExpiresAt(token.accessTokenExpiresAt ?? null);
      setStatus(tokenRef.current ? 'authenticated' : 'unauthenticated');
      return tokenRef.current;
    } catch {
      if (generation === authGeneration.current) void signOut();
      return null;
    }
  }, [signOut]);

  useEffect(() => {
    api.setAccessTokenRefresher(renewAccessToken);
    return () => api.setAccessTokenRefresher(null);
  }, [renewAccessToken]);

  // Refreshing access tokens never counts as user activity.
  useEffect(() => {
    if (status !== 'authenticated') return;
    const id = window.setInterval(() => void renewAccessToken(), 12 * 60 * 1000);
    return () => window.clearInterval(id);
  }, [status, renewAccessToken]);

  // Renew access tokens before expiry while the user remains active; there
  // is no fixed one-hour logout deadline.
  useEffect(() => {
    if (status !== 'authenticated' || !accessTokenExpiresAt) return;
    const delay = Math.max(0, new Date(accessTokenExpiresAt).getTime() - Date.now() + 100);
    const id = window.setTimeout(() => void renewAccessToken(), delay);
    return () => window.clearTimeout(id);
  }, [status, accessTokenExpiresAt, renewAccessToken]);

  // One timer serves every role. Only actual keyboard, pointer, touch, or scroll
  // input resets the 40-minute idle clock; polling and token refreshes do not.
  useEffect(() => {
    if (status !== 'authenticated') return;
    let lastMotionWrite = 0;
    const checkIdle = () => {
      const lastActivity = window.localStorage.getItem(LAST_ACTIVITY_KEY);
      if (lastActivity === null || idleExpired(lastActivity)) void signOut();
    };
    const recordActivity = (event: Event) => {
      const now = Date.now();
      if (event.type === 'pointermove' && now - lastMotionWrite < 5000) return;
      if (event.type === 'pointermove') lastMotionWrite = now;
      if (idleExpired(window.localStorage.getItem(LAST_ACTIVITY_KEY), now)) {
        void signOut();
        return;
      }
      window.localStorage.setItem(LAST_ACTIVITY_KEY, String(now));
    };
    const onStorage = (event: StorageEvent) => {
      if ((event.key === LAST_ACTIVITY_KEY && event.newValue === null)
          || (event.key === SIGNED_OUT_KEY && event.newValue === '1')) void signOut();
    };
    const events = ['keydown', 'pointerdown', 'pointermove', 'touchstart', 'wheel'];
    events.forEach((event) => window.addEventListener(event, recordActivity, { passive: true }));
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', checkIdle);
    const interval = window.setInterval(checkIdle, 1000);
    checkIdle();
    return () => {
      events.forEach((event) => window.removeEventListener(event, recordActivity));
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', checkIdle);
      window.clearInterval(interval);
    };
  }, [status, signOut]);

  const login = useCallback(async (username: string, password: string) => {
    const generation = ++authGeneration.current;
    const response = await api.login({ username, password });
    if (generation !== authGeneration.current) return null;
    queryClient.clear();
    tokenRef.current = response.accessToken ?? null;
    window.localStorage.removeItem(SIGNED_OUT_KEY);
    window.localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));
    setAccessToken(tokenRef.current);
    setAccessTokenExpiresAt(response.accessTokenExpiresAt ?? null);
    setStatus(tokenRef.current ? 'authenticated' : 'unauthenticated');
    return tokenRef.current;
  }, [queryClient]);

  return (
    <AuthContext.Provider value={{ accessToken, status, login, logout: signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider');
  return context;
}
