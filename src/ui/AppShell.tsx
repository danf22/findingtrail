import type { ReactNode } from 'react';
import { useDataSource } from '../data/DataProvider';
import { listHref, metricsHref } from './router';
export function AppShell({
  active,
  signOut,
  children,
}: {
  active: 'list' | 'metrics';
  signOut?: () => void;
  children: ReactNode;
}) {
  const { mode } = useDataSource();
  return (
    <div className="shell">
      {mode === 'demo' ? (
        <div className="banner" role="status">Modo demo local (datos sintéticos)</div>
      ) : null}
      <header className="topbar">
        <h1>Aikido PR Insights</h1>
        <nav aria-label="Principal">
          <a href={listHref()} aria-current={active === 'list' ? 'page' : undefined}>Hilos</a>
          <a href={metricsHref()} aria-current={active === 'metrics' ? 'page' : undefined}>Métricas</a>
          {signOut ? <button type="button" onClick={signOut}>Cerrar sesión</button> : null}
        </nav>
      </header>
      <main>{children}</main>
      <footer>
        Los comentarios pueden contener información sensible. Las credenciales conocidas se enmascaran como [REDACTED].
      </footer>
    </div>
  );
}
