import { useState } from 'react';
import { MAX_DASHBOARD_TITLE, parseDashboardSpec, type DashboardSpec, type ThreadRow } from '@findingtrail/domain';
import { useDataSource } from '../../data/DataProvider';
import type { DashboardsApi, SavedDashboard } from '../../data/types';
import { boardHref, navigate } from '../router';
import { ErrorState, Loading } from '../states';
import { useAsync } from '../useAsync';
import { DashboardCanvas, WidgetView, widgetTitle } from './WidgetView';

const messageOf = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Something went wrong. Try again.');

interface Props {
  item: SavedDashboard;
  api: DashboardsApi;
  /** Admins (and the demo user) can publish and unpublish. */
  admin: boolean;
  /** Reloads the list after a change. */
  onChanged: () => Promise<void>;
}

export function DashboardView({ item, api, admin, onChanged }: Props) {
  const source = useDataSource();
  const { state, retry } = useAsync(() => source.listAllThreadRows(), 'rows');
  const [renaming, setRenaming] = useState(false);
  const [draftTitle, setDraftTitle] = useState(item.title);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const saveSpec = (spec: DashboardSpec) =>
    run(async () => {
      const parsed = parseDashboardSpec(spec);
      if (!parsed.ok) throw new Error('This dashboard is not valid.');
      await api.update(item.id, { spec: parsed.spec });
      await onChanged();
    });
  const move = (index: number, delta: -1 | 1) => {
    const widgets = [...item.spec.widgets];
    const target = index + delta;
    if (target < 0 || target >= widgets.length) return;
    [widgets[index], widgets[target]] = [widgets[target], widgets[index]];
    void saveSpec({ ...item.spec, widgets });
  };
  const removeWidget = (index: number) => void saveSpec({ ...item.spec, widgets: item.spec.widgets.filter((_, i) => i !== index) });
  const rename = () => {
    const title = draftTitle.trim();
    if (title.length < 1 || title.length > MAX_DASHBOARD_TITLE) {
      setError(`The title must have 1 to ${MAX_DASHBOARD_TITLE} characters.`);
      return;
    }
    void run(async () => {
      await api.update(item.id, { title });
      await onChanged();
      setRenaming(false);
    });
  };
  const duplicate = () =>
    run(async () => {
      const title = `Copy of ${item.title}`.slice(0, MAX_DASHBOARD_TITLE);
      const copy = await api.create({ title, spec: item.spec });
      await onChanged();
      navigate(boardHref('mine', copy.id));
    });
  const remove = () =>
    run(async () => {
      await api.remove(item.id);
      await onChanged();
      navigate(boardHref(item.mine ? 'mine' : 'shared'));
    });
  const publish = (published: boolean) =>
    run(async () => {
      await api.setPublished(item.id, published);
      await onChanged();
    });

  const owned = item.mine;
  const widgets = item.spec.widgets;
  return (
    <article className="board-view" aria-label={item.title}>
      <p><a href={boardHref(owned ? 'mine' : 'shared')}>← Back to {owned ? 'My dashboards' : 'Shared'}</a></p>
      <div className="board-head">
        {renaming ? (
          <form
            className="board-rename"
            onSubmit={(e) => {
              e.preventDefault();
              rename();
            }}
          >
            <label>
              Dashboard title
              <input value={draftTitle} maxLength={MAX_DASHBOARD_TITLE} onChange={(e) => setDraftTitle(e.target.value)} />
            </label>
            <button type="submit" className="btn-primary" disabled={busy}>Save title</button>
            <button type="button" onClick={() => { setRenaming(false); setDraftTitle(item.title); setError(null); }}>Cancel</button>
          </form>
        ) : (
          <h3>{item.title}</h3>
        )}
        {item.published ? <span className="badge-published">Shared with everyone</span> : null}
        {api.sample ? <span className="badge-sample">Sample: demo data, kept in memory only</span> : null}
      </div>
      <div className="board-actions">
        {owned && !renaming ? <button type="button" onClick={() => { setDraftTitle(item.title); setRenaming(true); }} disabled={busy}>Rename</button> : null}
        {!owned ? <button type="button" onClick={() => void duplicate()} disabled={busy}>Duplicate to My dashboards</button> : null}
        {admin && owned && !item.published ? <button type="button" onClick={() => void publish(true)} disabled={busy}>Publish</button> : null}
        {admin && item.published ? <button type="button" onClick={() => void publish(false)} disabled={busy}>Unpublish</button> : null}
        {owned && !confirming ? <button type="button" onClick={() => setConfirming(true)} disabled={busy}>Delete dashboard</button> : null}
      </div>
      {confirming ? (
        <div className="board-confirm" role="alertdialog" aria-label="Confirm delete">
          <p>Delete “{item.title}”? This cannot be undone.</p>
          <button type="button" className="btn-primary" onClick={() => void remove()} disabled={busy}>Confirm delete</button>
          <button type="button" onClick={() => setConfirming(false)}>Cancel</button>
        </div>
      ) : null}
      {error ? <p role="alert" className="status-error">{error}</p> : null}
      {state.status === 'loading' ? <Loading label="Loading dashboard…" cards={3} rows={0} /> : null}
      {state.status === 'error' ? <ErrorState message="Could not load the data." retry={retry} /> : null}
      {state.status === 'ready' ? (
        owned ? (
          <div className="widget-grid">
            <DashboardCanvasOwned item={item} rows={state.data} busy={busy} move={move} removeWidget={removeWidget} />
          </div>
        ) : (
          <DashboardCanvas widgets={widgets} rows={state.data} />
        )
      ) : null}
    </article>
  );
}

function DashboardCanvasOwned({
  item,
  rows,
  busy,
  move,
  removeWidget,
}: {
  item: SavedDashboard;
  rows: ThreadRow[];
  busy: boolean;
  move: (index: number, delta: -1 | 1) => void;
  removeWidget: (index: number) => void;
}) {
  const widgets = item.spec.widgets;
  return (
    <>
      {widgets.map((w, i) => {
        const title = widgetTitle(w);
        return (
          <div key={w.id} className={`widget-cell widget-${w.type}`}>
            <div className="widget-tools" role="group" aria-label={`Arrange ${title}`}>
              <button type="button" aria-label={`Move ${title} up`} disabled={busy || i === 0} onClick={() => move(i, -1)}>↑</button>
              <button type="button" aria-label={`Move ${title} down`} disabled={busy || i === widgets.length - 1} onClick={() => move(i, 1)}>↓</button>
              <button type="button" aria-label={`Remove ${title}`} disabled={busy || widgets.length === 1} onClick={() => removeWidget(i)}>×</button>
            </div>
            <WidgetView widget={w} rows={rows} />
          </div>
        );
      })}
    </>
  );
}
