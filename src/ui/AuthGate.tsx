import type { ReactNode } from 'react';
import { useDataSource } from '../data/DataProvider';
/** Demo mode: no login. Backend mode: temporary placeholder until the sign-in flow is added. */
export function AuthGate({ children }: { children: (signOut?: () => void) => ReactNode }) {
  const { mode } = useDataSource();
  if (mode === 'demo') return <>{children()}</>;
  return <p role="status">Sign-in not available yet.</p>;
}
