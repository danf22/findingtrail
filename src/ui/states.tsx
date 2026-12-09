import type { ReactNode } from 'react';
const Icon = ({ children }: { children: ReactNode }) => (
  <svg className="state-icon" width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);
/** Skeleton placeholder. `label` is the accessible loading message. */
export function Loading({ label, rows = 6, cards = 0 }: { label: string; rows?: number; cards?: number }) {
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      {cards > 0 ? (
        <div className="cards" aria-hidden="true">
          {Array.from({ length: cards }, (_, i) => <span key={i} className="skeleton skeleton-card" />)}
        </div>
      ) : null}
      {rows > 0 ? (
        <div className="skeleton-list" aria-hidden="true">
          {Array.from({ length: rows }, (_, i) => <span key={i} className="skeleton skeleton-row" />)}
        </div>
      ) : null}
    </div>
  );
}
export function EmptyState({ message, hint, action }: { message: string; hint?: string; action?: { label: string; onClick: () => void } }) {
  return (
    <div className="state-card state-empty" role="status">
      <span className="radar" aria-hidden="true">
        <Icon>
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </Icon>
      </span>
      <p className="state-title">{message}</p>
      {hint ? <p className="state-hint">{hint}</p> : null}
      {action ? <button type="button" onClick={action.onClick}>{action.label}</button> : null}
    </div>
  );
}
export function ErrorState({ message, retry, children }: { message: string; retry: () => void; children?: ReactNode }) {
  return (
    <div className="state-card state-error" role="alert">
      <Icon>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7.5v5M12 16.2v.1" />
      </Icon>
      <p className="state-title">{message}</p>
      <button type="button" onClick={retry}>Try again</button>
      {children}
    </div>
  );
}
