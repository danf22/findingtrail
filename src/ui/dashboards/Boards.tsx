import { useCallback, useEffect, useState } from 'react';
import type { Role } from '../../auth/authClient';
import { useDataSource } from '../../data/DataProvider';
import type { SavedDashboard } from '../../data/types';
import { formatDate } from '../labels';
import { boardHref, navigate } from '../router';
import { EmptyState, ErrorState, Loading } from '../states';
import { DashboardView } from './DashboardView';
import { NewDashboard } from './NewDashboard';
import { openInEditMode, shouldEditOnOpen } from './startPage';

const ASSISTANT_PROMPT = 'Build a board-level dashboard with open critical findings and a weekly trend';

/** The "My dashboards" and "Shared" tabs: a list, or one dashboard when `dash` is set. */
export function Boards({ scope, dash, role }: { scope: 'mine' | 'shared'; dash?: string; role?: Role }) {
  const source = useDataSource();
  const api = source.dashboards;
  const [items, setItems] = useState<SavedDashboard[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [creating, setCreating] = useState(false);
  const load = useCallback(async () => {
    if (!api) return;
    try {
      setItems(await api.list());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [api]);
  useEffect(() => {
    setItems(null);
    void load();
  }, [load]);
  if (!api) return null;
  if (failed) return <ErrorState message="Could not load dashboards." retry={() => void load()} />;
  if (!items) return <Loading label="Loading dashboards…" rows={3} />;

  // The demo has no sign-in, so its sample user can try publishing.
  const admin = role === 'admin' || (role === undefined && source.mode === 'demo');
  const list = items.filter((d) => (scope === 'mine' ? d.mine : d.published));
  const selected = dash ? items.find((d) => d.id === dash && (scope === 'mine' ? d.mine : d.published)) : undefined;
  if (selected) {
    return <DashboardView key={selected.id} item={selected} api={api} admin={admin} onChanged={load} startEditing={shouldEditOnOpen(selected.id)} />;
  }

  return (
    <div className="board-list">
      {api.sample ? <p className="badge-sample">Sample: demo data, dashboards are kept in memory only</p> : null}
      {dash ? <p role="alert" className="status-error">That dashboard is not available.</p> : null}
      {scope === 'mine' && !creating ? (
        <p>
          <button type="button" className="btn-primary" onClick={() => setCreating(true)}>+ New dashboard</button>
        </p>
      ) : null}
      {scope === 'mine' && creating ? (
        <NewDashboard
          api={api}
          onCancel={() => setCreating(false)}
          onCreated={(d) => {
            setCreating(false);
            openInEditMode(d.id);
            void load().then(() => navigate(boardHref('mine', d.id)));
          }}
        />
      ) : null}
      {list.length === 0 ? (
        scope === 'mine' ? (
          <EmptyState message="No dashboards yet." hint={`Create one with New dashboard, or ask the assistant: "${ASSISTANT_PROMPT}".`} />
        ) : (
          <EmptyState message="No shared dashboards yet." hint="Dashboards that an admin publishes appear here for everyone." />
        )
      ) : (
        <ul className="board-items" aria-label={scope === 'mine' ? 'My dashboards' : 'Shared dashboards'}>
          {list.map((d) => (
            <li key={d.id}>
              <a href={boardHref(scope, d.id)}>{d.title}</a>
              <span className="muted">
                {d.spec.widgets.length} {d.spec.widgets.length === 1 ? 'widget' : 'widgets'} · updated {formatDate(d.updatedAt)}
              </span>
              {d.published ? <span className="badge-published">Shared</span> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
