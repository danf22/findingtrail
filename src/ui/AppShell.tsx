import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Role } from '../auth/authClient';
import { useDataSource } from '../data/DataProvider';
import { BrandMark } from './BrandMark';
import { ChatPanel } from './chat/ChatPanel';
import { adminHref, developersHref, insightsHref, listHref, metricsHref, navigate } from './router';
import { ThemeToggle } from './theme/ThemeToggle';
export function AppShell({
  active,
  signOut,
  role,
  openAssistant = false,
  exitDemo,
  children,
}: {
  /** Set while a signed-out visitor explores the public demo: leaves it and returns to the product page. */
  exitDemo?: () => void;
  active: 'list' | 'metrics' | 'insights' | 'developers' | 'admin';
  signOut?: () => void;
  role?: Role;
  /** Opens the assistant once when the shell appears, so users see it right after they sign in. */
  openAssistant?: boolean;
  children: ReactNode;
}) {
  const { mode, chat } = useDataSource();
  const [chatOpen, setChatOpen] = useState(false);
  const launcher = useRef<HTMLButtonElement>(null);
  const autoOpened = useRef(false);
  useEffect(() => {
    if (!openAssistant || !chat || autoOpened.current) return;
    autoOpened.current = true;
    setChatOpen(true);
  }, [openAssistant, chat]);
  const closeChat = () => {
    setChatOpen(false);
    launcher.current?.focus();
  };
  return (
    <div className="shell">
      {mode === 'demo' ? (
        <div className="banner" role="status">
          Demo mode: synthetic data
          {exitDemo ? (
            <>
              {' · '}
              <a href="#/signin" className="banner-link">Sign in to your workspace</a>
            </>
          ) : null}
        </div>
      ) : null}
      <header className="topbar">
        <div className="brand">
          <BrandMark />
          <h1>FindingTrail</h1>
        </div>
        <nav aria-label="Main">
          <a href={listHref()} aria-current={active === 'list' ? 'page' : undefined}>Threads</a>
          <a href={metricsHref()} aria-current={active === 'metrics' ? 'page' : undefined}>Metrics</a>
          <a href={insightsHref()} aria-current={active === 'insights' ? 'page' : undefined}>Insights</a>
          <a href={developersHref()} aria-current={active === 'developers' ? 'page' : undefined}>Developers</a>
          {role === 'admin' || role === 'auditor' ? (
            <a href={adminHref()} aria-current={active === 'admin' ? 'page' : undefined}>Admin</a>
          ) : null}
        </nav>
        <div className="topbar-actions">
          {chat ? (
            <button
              ref={launcher}
              type="button"
              aria-expanded={chatOpen}
              aria-haspopup="dialog"
              onClick={() => (chatOpen ? closeChat() : setChatOpen(true))}
            >
              Assistant
            </button>
          ) : null}
          <ThemeToggle />
          {role ? <span className="role-badge">{role === 'admin' ? 'Admin' : role === 'auditor' ? 'Read-only admin' : 'Viewer'}</span> : null}
          {signOut ? <button type="button" onClick={signOut}>Sign out</button> : null}
          {exitDemo ? <button type="button" onClick={exitDemo}>Exit demo</button> : null}
        </div>
      </header>
      <main>{children}</main>
      {chat ? (
        <ChatPanel
          api={chat}
          open={chatOpen}
          onClose={closeChat}
          // Public demo visitors see the assistant behind a trial offer instead of a working chat.
          locked={exitDemo !== undefined}
          onSignIn={exitDemo ? () => navigate('#/signin') : undefined}
        />
      ) : null}
      <footer>
        Comments may contain sensitive information. Known credentials are masked as [REDACTED].
      </footer>
    </div>
  );
}
