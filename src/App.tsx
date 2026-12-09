import { useEffect } from 'react';
import { Admin } from './ui/Admin';
import { AppShell } from './ui/AppShell';
import { AuthGate } from './ui/AuthGate';
import { Dashboard } from './ui/Dashboard';
import { Explorer } from './ui/Explorer';
import { adminHref, hasInstallReturn, navigate, useRoute } from './ui/router';
import { ThreadDetail } from './ui/ThreadDetail';
import { ThemeProvider } from './ui/theme/ThemeProvider';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/explorer.css';
export default function App() {
  const route = useRoute();
  // The GitHub App Setup URL is the site root, so the install return lands outside the hash routes.
  useEffect(() => {
    if (hasInstallReturn(window.location.search) && window.location.hash !== adminHref()) navigate(adminHref(), true);
  }, []);
  return (
    <ThemeProvider>
      <AuthGate>
        {(signOut, role) => (
          <AppShell active={route.name === 'metrics' || route.name === 'admin' ? route.name : 'list'} signOut={signOut} role={role}>
            {route.name === 'admin' ? (
              <Admin role={role} />
            ) : route.name === 'thread' ? (
              <ThreadDetail key={route.id} id={route.id} back={route.back} />
            ) : route.name === 'metrics' ? (
              <Dashboard filters={route.filters} />
            ) : (
              <Explorer filters={route.filters} />
            )}
          </AppShell>
        )}
      </AuthGate>
    </ThemeProvider>
  );
}
