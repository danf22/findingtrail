import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { onSessionExpired } from '../data/sessionExpired';
import { SESSION_EXPIRED_MESSAGE, type AuthApi, type Role, type StepResult, type Verification } from './authClient';

export type AuthStatus = 'loading' | 'signed-out' | 'mfa-challenge' | 'mfa-enrollment' | 'needs-verification' | 'signed-in';

interface AuthContextValue {
  status: AuthStatus;
  role: Role;
  /** True right after an interactive sign-in (password, TOTP or enrollment), false for a restored session. */
  freshSignIn: boolean;
  /** Message to show on the sign-in screen (for example after the session expired). */
  notice: string | null;
  api: AuthApi;
  /** Set while status is 'needs-verification': the address to verify and whether it is an @amazon.com one. */
  verification: Omit<Verification, 'kind'> | null;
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
  const [verification, setVerification] = useState<Omit<Verification, 'kind'> | null>(null);

  useEffect(() => {
    let alive = true;
    api.session().then((s) => {
      if (!alive) return;
      if (s.kind === 'signed-in') {
        setRole(s.role);
        setStatus('signed-in');
      } else if (s.kind === 'needs-verification') {
        setVerification({ email: s.email, amazon: s.amazon });
        setStatus('needs-verification');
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
      setVerification(null);
      setStatus('signed-in');
    } else if (result.kind === 'needs-verification') {
      setVerification({ email: result.email, amazon: result.amazon });
      setStatus('needs-verification');
    } else setStatus(result.kind === 'needs-totp' ? 'mfa-challenge' : 'mfa-enrollment');
    return true;
  }, []);

  const signOut = useCallback(() => {
    void api.signOut();
    setNotice(null);
    setFreshSignIn(false);
    setVerification(null);
    setStatus('signed-out');
  }, [api]);

  const value = useMemo(
    () => ({ status, role, freshSignIn, notice, verification, api, apply, signOut }),
    [status, role, freshSignIn, notice, verification, api, apply, signOut],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
