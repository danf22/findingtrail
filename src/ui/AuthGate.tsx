import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AuthProvider, useAuth } from '../auth/AuthProvider';
import { createAuthApi, type AuthApi, type AuthClientLike, type Role } from '../auth/authClient';
import { MfaChallengeScreen } from '../auth/screens/MfaChallengeScreen';
import { MfaEnrollmentScreen } from '../auth/screens/MfaEnrollmentScreen';
import { SignInScreen } from '../auth/screens/SignInScreen';
import { SIGN_UP_HASH, SignUpScreen } from '../auth/screens/SignUpScreen';
import { VerifyEmailScreen } from '../auth/screens/VerifyEmailScreen';
import { backendConfig, getBackendClient } from '../data/backendClient';
import { DataProvider, useDataSource } from '../data/DataProvider';
import { createDemoSource } from '../data/demoSource';
import { Landing, SIGN_IN_HASH } from './landing/Landing';
import { navigate } from './router';

/**
 * `freshSignIn` is true right after the user signed in (not after a page reload with a saved session).
 * `exitDemo` is set while a signed-out visitor explores the in-browser demo.
 */
type Children = (signOut?: () => void, role?: Role, freshSignIn?: boolean, exitDemo?: () => void) => ReactNode;

/** Session flag for the public demo, so a reload keeps the visitor inside it. */
export const DEMO_KEY = 'findingtrail-public-demo';
const readDemo = () => {
  try {
    return window.sessionStorage.getItem(DEMO_KEY) === '1';
  } catch {
    return false;
  }
};
const writeDemo = (on: boolean) => {
  try {
    if (on) window.sessionStorage.setItem(DEMO_KEY, '1');
    else window.sessionStorage.removeItem(DEMO_KEY);
  } catch {
    /* storage unavailable: the demo lasts until the next reload */
  }
};

function useHash(): string {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const on = () => setHash(window.location.hash);
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash;
}

/**
 * What a signed-out visitor sees: the product page, the sign-in form (`#/signin`, or after the session expired)
 * or the full app over synthetic data that never leaves the browser.
 */
function PublicSite({ children }: { children: Children }) {
  const { notice } = useAuth();
  const hash = useHash();
  const [demo, setDemo] = useState(readDemo);
  const demoSource = useMemo(() => (demo ? createDemoSource() : null), [demo]);
  // The demo banner links to #/signin: leave the demo when the visitor follows it.
  useEffect(() => {
    if (demo && (hash === SIGN_IN_HASH || hash === SIGN_UP_HASH)) {
      writeDemo(false);
      setDemo(false);
    }
  }, [demo, hash]);
  const toTop = () => window.scrollTo({ top: 0 });
  const signIn = () => {
    writeDemo(false);
    setDemo(false);
    navigate(SIGN_IN_HASH);
    toTop();
  };
  const startDemo = () => {
    writeDemo(true);
    setDemo(true);
    navigate('#/', true);
    toTop();
  };
  const exitDemo = () => {
    writeDemo(false);
    setDemo(false);
    navigate('#/', true);
    toTop();
  };
  const signUp = () => {
    writeDemo(false);
    setDemo(false);
    navigate(SIGN_UP_HASH);
    toTop();
  };
  const back = () => navigate('#/', true);
  if (demo && demoSource) return <DataProvider source={demoSource}>{children(undefined, undefined, false, exitDemo)}</DataProvider>;
  if (!notice && hash === SIGN_UP_HASH) return <SignUpScreen onSignIn={signIn} onBack={back} />;
  if (notice || hash === SIGN_IN_HASH) return <SignInScreen onBack={back} onSignUp={signUp} />;
  return <Landing onSignIn={signIn} onDemo={startDemo} onSignUp={signUp} />;
}

function Screens({ children }: { children: Children }) {
  const { status, signOut, role, freshSignIn } = useAuth();
  // After signing in from #/signin, open the app home instead of an unknown route.
  useEffect(() => {
    if (status === 'signed-in' && (window.location.hash === SIGN_IN_HASH || window.location.hash === SIGN_UP_HASH)) navigate('#/', true);
  }, [status]);
  if (status === 'loading') return <p role="status">Loading…</p>;
  if (status === 'mfa-challenge') return <MfaChallengeScreen />;
  if (status === 'mfa-enrollment') return <MfaEnrollmentScreen />;
  if (status === 'needs-verification') return <VerifyEmailScreen />;
  if (status === 'signed-out') return <PublicSite>{children}</PublicSite>;
  return <>{children(signOut, role, freshSignIn)}</>;
}

/** `client` is for tests; in the app the shared SDK client is used so sign-in and data requests share one session. */
export function AuthGate({ children, client }: { children: Children; client?: AuthClientLike }) {
  const { mode } = useDataSource();
  const [api, setApi] = useState<AuthApi | null>(client ? createAuthApi(client) : null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (mode === 'demo' || api) return;
    const config = backendConfig();
    if (!config) {
      setFailed(true);
      return;
    }
    getBackendClient(config).then(
      (c) => setApi(createAuthApi(c)),
      () => setFailed(true),
    );
  }, [mode, api]);

  if (mode === 'demo') return <>{children()}</>;
  if (failed) return <p role="alert">Could not connect to the sign-in service.</p>;
  if (!api) return <p role="status">Loading…</p>;
  return (
    <AuthProvider api={api}>
      <Screens>{children}</Screens>
    </AuthProvider>
  );
}
