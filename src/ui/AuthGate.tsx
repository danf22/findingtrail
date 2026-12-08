import { lazy, Suspense, type ReactNode } from 'react';
import { useDataSource } from '../data/DataProvider';
const AmplifyAuth = lazy(() => import('./AmplifyAuth'));
/** Demo mode: no login. Amplify mode: Authenticator loaded on demand. */
export function AuthGate({ children }: { children: (signOut?: () => void) => ReactNode }) {
  const { mode } = useDataSource();
  if (mode === 'demo') return <>{children()}</>;
  return (
    <Suspense fallback={<p role="status">Loading…</p>}>
      <AmplifyAuth>{children}</AmplifyAuth>
    </Suspense>
  );
}
