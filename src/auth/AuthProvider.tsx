import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { onSessionExpired } from '../data/sessionExpired';
import { SESSION_EXPIRED_MESSAGE, type AuthApi, type Role, type StepResult } from './authClient';

export type AuthStatus = 'loading' | 'signed-out' | 'mfa-challenge' | 'mfa-enrollment' | 'signed-in';

interface AuthContextValue {
  status: AuthStatus;
  role: Role;
  /** True right after an interactive sign-in (password, TOTP or enrollment), false for a restored session. */
  freshSignIn: boolean;
  /** Message to show on the sign-in screen (for example after the session expired). */
  notice: string | null;
  api: AuthApi;
  /** Applies the result of a sign-in step to the state; returns true if it was not an error. */
  apply(result: StepResult): boolean;
  signOut(): void;
}

const Ctx = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth requires AuthProvider');
  return v;
}

export function AuthProvider({ api, children }: { api: AuthApi; children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [role, setRole] = useState<Role>('viewer');
  const [notice, setNotice] = useState<string | null>(null);
  const [freshSignIn, setFreshSignIn] = useState(false);

  useEffect(() => {
    let alive = true;
    api.session().then((s) => {
      if (!alive) return;
      if (s.kind === 'signed-in') {
        setRole(s.role);
        setStatus('signed-in');
      } else setStatus(s.kind === 'needs-enrollment' ? 'mfa-enrollment' : 'signed-out');
    });
    return () => {
      alive = false;
    };
  }, [api]);

  useEffect(
    () =>
      onSessionExpired(() => {
        void api.signOut();
        setNotice(SESSION_EXPIRED_MESSAGE);
        setFreshSignIn(false);
        setStatus('signed-out');
      }),
    [api],
  );

  const apply = useCallback((result: StepResult) => {
    if (result.kind === 'error') return false;
    setNotice(null);
    if (result.kind === 'signed-in') {
      setRole(result.role);
      setFreshSignIn(true);
      setStatus('signed-in');
    } else setStatus(result.kind === 'needs-totp' ? 'mfa-challenge' : 'mfa-enrollment');
    return true;
  }, []);

  const signOut = useCallback(() => {
    void api.signOut();
    setNotice(null);
    setFreshSignIn(false);
    setStatus('signed-out');
  }, [api]);

  const value = useMemo(
    () => ({ status, role, freshSignIn, notice, api, apply, signOut }),
    [status, role, freshSignIn, notice, api, apply, signOut],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
