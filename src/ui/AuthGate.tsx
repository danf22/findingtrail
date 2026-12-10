import { useEffect, useState, type ReactNode } from 'react';
import { AuthProvider, useAuth } from '../auth/AuthProvider';
import { createAuthApi, type AuthApi, type AuthClientLike, type Role } from '../auth/authClient';
import { MfaChallengeScreen } from '../auth/screens/MfaChallengeScreen';
import { MfaEnrollmentScreen } from '../auth/screens/MfaEnrollmentScreen';
import { SignInScreen } from '../auth/screens/SignInScreen';
import { backendConfig, getBackendClient } from '../data/backendClient';
import { useDataSource } from '../data/DataProvider';

/** `freshSignIn` is true right after the user signed in (not after a page reload with a saved session). */
type Children = (signOut?: () => void, role?: Role, freshSignIn?: boolean) => ReactNode;

function Screens({ children }: { children: Children }) {
  const { status, signOut, role, freshSignIn } = useAuth();
  if (status === 'loading') return <p role="status">Loading…</p>;
  if (status === 'mfa-challenge') return <MfaChallengeScreen />;
  if (status === 'mfa-enrollment') return <MfaEnrollmentScreen />;
  if (status === 'signed-out') return <SignInScreen />;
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
