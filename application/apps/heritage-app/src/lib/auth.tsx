import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

export interface AuthUser {
  id: string;
  email: string;
  displayName: string | null;
  role: 'ADMIN' | 'MEMBER';
  canvasVersion?: number;
  treeRoles?: Record<string, TreeRole>;
}

export type TreeRole = 'VIEWER' | 'CONTRIBUTOR';

interface AuthStatus {
  setupRequired: boolean;
  instance?: string;
  passkeysEnabled: boolean;
  invitationsEnabled?: boolean;
}

interface AuthValue {
  user: AuthUser | null;
  loading: boolean;
  status: AuthStatus | null;
  statusError: boolean;
  refreshStatus(): Promise<void>;
  refreshSession(): Promise<AuthUser | null>;
  login(email: string, password: string): Promise<void>;
  signup(email: string, password: string, setupCode: string, displayName?: string): Promise<void>;
  logout(): Promise<void>;
  // Accept an invitation. Anonymous visitors pass account details to create a
  // MEMBER account; logged-in users pass nothing and just gain the membership.
  acceptInvitation(
    token: string,
    account?: { email: string; password: string; displayName?: string },
  ): Promise<{ treeId: string; role: TreeRole }>;
}

const AuthContext = createContext<AuthValue | null>(null);

export function loginDestination(state: { returnTo?: unknown } | null | undefined) {
  const destination = state?.returnTo;
  return typeof destination === 'string' && /^\/(?:account|administration|trees(?:\/[a-z0-9_-]+)?)$/i.test(destination)
    ? destination : '/trees';
}

export class AuthRequestError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

async function post(path: string, body?: unknown) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'include',
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = (data as { message?: string | string[] }).message;
    throw new AuthRequestError(response.status,
      Array.isArray(message) ? message[0] : (message ?? `HTTP ${response.status}`),
    );
  }
  return data;
}

async function readSession(signal?: AbortSignal): Promise<AuthUser | null> {
  const response = await fetch('/api/auth/me', { credentials: 'include', cache: 'no-store', signal });
  if (response.status === 401 || response.status === 403) return null;
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json() as Promise<AuthUser>;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [statusError, setStatusError] = useState(false);

  const refreshStatus = useCallback(async (signal?: AbortSignal) => {
    setStatusError(false);
    try {
      const response = await fetch('/api/auth/status', { credentials: 'include', cache: 'no-store', signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const value = await response.json() as AuthStatus;
      if (typeof value.setupRequired !== 'boolean' || typeof value.passkeysEnabled !== 'boolean') throw new Error('Invalid status');
      if (!signal?.aborted) setStatus(value);
    } catch {
      if (!signal?.aborted) setStatusError(true);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void refreshStatus(controller.signal);
    return () => controller.abort();
  }, [refreshStatus]);

  const refreshSession = useCallback(async () => {
    const active = await readSession();
    setUser(active);
    setLoading(false);
    return active;
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    // In dev the API may still be booting when the page loads (vite is up
    // first, nest restarts on file changes): retry before deciding
    // the visitor is anonymous. A 401 is a real answer — no retry.
    const bootstrap = async () => {
      for (let attempt = 0; attempt < 6; attempt++) {
        try {
          const active = await readSession(signal);
          if (signal.aborted) return;
          setUser(active);
          setLoading(false);
          return;
        } catch {
          // Network/proxy error: API not up yet, wait and retry
          if (signal.aborted) return;
          await new Promise((resolve) =>
            setTimeout(resolve, 400 * (attempt + 1)),
          );
        }
      }
      if (!signal.aborted) {
        setUser(null);
        setLoading(false);
      }
    };
    void bootstrap();
    return () => controller.abort();
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const data = (await post('/api/auth/login', { email, password })) as {
      user: AuthUser;
    };
    setUser(data.user);
  }, []);

  const signup = useCallback(
    async (email: string, password: string, setupCode: string, displayName?: string) => {
      const data = (await post('/api/auth/setup', {
        email,
        password,
        displayName,
        setupCode,
      })) as { user: AuthUser };
      setUser(data.user);
      setStatus(previous => previous ? { ...previous, setupRequired: false } : previous);
    },
    [],
  );

  const logout = useCallback(async () => {
    await post('/api/auth/logout');
    setUser(null);
  }, []);

  const acceptInvitation = useCallback<AuthValue['acceptInvitation']>(
    async (token, account) => {
      const data = (await post(
        `/api/auth/invitations/${token}/accept`,
        account ?? {},
      )) as { user: AuthUser; treeId: string; role: TreeRole };
      setUser(data.user);
      return { treeId: data.treeId, role: data.role };
    },
    [],
  );

  const value = useMemo<AuthValue>(
    () => ({ user, loading, status, statusError, refreshStatus, refreshSession, login, signup, logout, acceptInvitation }),
    [user, loading, status, statusError, refreshStatus, refreshSession, login, signup, logout, acceptInvitation],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used within AuthProvider');
  return value;
}
