import { useEffect } from 'react';
import { Admin } from './ui/Admin';
import { AppShell } from './ui/AppShell';
import { AuthGate } from './ui/AuthGate';
import { Dashboard } from './ui/Dashboard';
import { Developers } from './ui/Developers';
import { Insights } from './ui/Insights';
import { Report } from './ui/Report';
import './styles/report.css';
import { Explorer } from './ui/Explorer';
import { adminHref, hasInstallReturn, navigate, useRoute } from './ui/router';
import { ThreadDetail } from './ui/ThreadDetail';
import { ThemeProvider } from './ui/theme/ThemeProvider';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/explorer.css';
import './styles/insights.css';
import './styles/chat.css';
import './styles/dashboards.css';
import './styles/brand.css';
import './styles/landing.css';
export default function App() {
  const route = useRoute();
  // The GitHub App Setup URL is the site root, so the install return lands outside the hash routes.
  useEffect(() => {
    if (hasInstallReturn(window.location.search) && window.location.hash !== adminHref()) navigate(adminHref(), true);
  }, []);
  return (
    <ThemeProvider>
      <AuthGate>
        {(signOut, role, freshSignIn, exitDemo) => (
          <AppShell active={route.name === 'thread' ? 'list' : route.name === 'report' ? 'insights' : route.name} signOut={signOut} role={role} openAssistant={freshSignIn} exitDemo={exitDemo}>
            {route.name === 'admin' ? (
              <Admin role={role} />
            ) : route.name === 'thread' ? (
              <ThreadDetail key={route.id} id={route.id} back={route.back} role={role} />
            ) : route.name === 'insights' ? (
              <Insights filters={route.filters} role={role} />
            ) : route.name === 'report' ? (
              <Report filters={route.filters} />
            ) : route.name === 'developers' ? (
              <Developers filters={route.filters} />
            ) : route.name === 'metrics' ? (
              <Dashboard filters={route.filters} board={route.board} dash={route.dash} role={role} plain={route.plain} />
            ) : (
              <Explorer filters={route.filters} role={role} />
            )}
          </AppShell>
        )}
      </AuthGate>
    </ThemeProvider>
  );
}
