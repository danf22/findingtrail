import { lazy, Suspense, type ReactNode } from 'react';
import { useDataSource } from '../data/DataProvider';
const AmplifyAuth = lazy(() => import('./AmplifyAuth'));
/** Modo demo: sin login. Modo Amplify: Authenticator cargado bajo demanda. */
export function AuthGate({ children }: { children: (signOut?: () => void) => ReactNode }) {
  const { mode } = useDataSource();
  if (mode === 'demo') return <>{children()}</>;
  return (
    <Suspense fallback={<p role="status">Cargando…</p>}>
      <AmplifyAuth>{children}</AmplifyAuth>
    </Suspense>
  );
}
