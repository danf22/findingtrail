import { AppShell } from './ui/AppShell';
import { AuthGate } from './ui/AuthGate';
import { Dashboard } from './ui/Dashboard';
import { Explorer } from './ui/Explorer';
import { useRoute } from './ui/router';
import { ThreadDetail } from './ui/ThreadDetail';
import './styles.css';
export default function App() {
  const route = useRoute();
  return (
    <AuthGate>
      {(signOut, role) => (
        <AppShell active={route.name === 'metrics' ? 'metrics' : 'list'} signOut={signOut} role={role}>
          {route.name === 'thread' ? (
            <ThreadDetail key={route.id} id={route.id} back={route.back} />
          ) : route.name === 'metrics' ? (
            <Dashboard filters={route.filters} />
          ) : (
            <Explorer filters={route.filters} />
          )}
        </AppShell>
      )}
    </AuthGate>
  );
}
