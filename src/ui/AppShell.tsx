import type { ReactNode } from 'react';
import { useDataSource } from '../data/DataProvider';
import { BrandMark } from './BrandMark';
import { listHref, metricsHref } from './router';
import { ThemeToggle } from './theme/ThemeToggle';
export function AppShell({
  active,
  signOut,
  role,
  children,
}: {
  active: 'list' | 'metrics';
  signOut?: () => void;
  role?: 'admin' | 'viewer';
  children: ReactNode;
}) {
  const { mode } = useDataSource();
  return (
    <div className="shell">
      {mode === 'demo' ? (
        <div className="banner" role="status">Demo mode: synthetic data</div>
      ) : null}
      <header className="topbar">
        <div className="brand">
          <BrandMark />
          <h1>Aikido PR Insights</h1>
        </div>
        <nav aria-label="Main">
          <a href={listHref()} aria-current={active === 'list' ? 'page' : undefined}>Threads</a>
          <a href={metricsHref()} aria-current={active === 'metrics' ? 'page' : undefined}>Metrics</a>
        </nav>
        <div className="topbar-actions">
          <ThemeToggle />
          {role ? <span className="role-badge">{role === 'admin' ? 'Admin' : 'Viewer'}</span> : null}
          {signOut ? <button type="button" onClick={signOut}>Sign out</button> : null}
        </div>
      </header>
      <main>{children}</main>
      <footer>
        Comments may contain sensitive information. Known credentials are masked as [REDACTED].
      </footer>
    </div>
  );
}
