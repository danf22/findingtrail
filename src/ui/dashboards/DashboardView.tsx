import { useEffect, useRef, useState } from 'react';
import {
  MAX_DASHBOARD_TITLE,
  MAX_WIDGETS,
  parseDashboardSpec,
  widgetSize,
  type DashboardSpec,
  type DashboardWidget,
  type ThreadFilters,
  type ThreadRow,
  type WidgetColor,
  type WidgetSize,
} from '@findingtrail/domain';
import { useDataSource } from '../../data/DataProvider';
import type { DashboardsApi, SavedDashboard } from '../../data/types';
import { boardHref, navigate } from '../router';
import { ErrorState, Loading } from '../states';
import { useAsync } from '../useAsync';
import { cellClass, DashboardCanvas, WidgetView, widgetTitle } from './WidgetView';
import { ColorPicker, WidgetEditor } from './WidgetEditor';
import { WidgetGallery } from './WidgetGallery';
import { clearEditOnOpen, readStartPage, writeStartPage } from './startPage';
import { SIZE_OPTIONS } from './widgetMeta';

const messageOf = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Something went wrong. Try again.');

interface Props {
  item: SavedDashboard;
  api: DashboardsApi;
  /** Admins (and the demo user) can publish and unpublish. */
  admin: boolean;
  /** Reloads the list after a change. */
  onChanged: () => Promise<void>;
  /** Opens in edit mode (a dashboard just created from a template). */
  startEditing?: boolean;
}
export function DashboardView({ item, api, admin, onChanged, startEditing = false }: Props) {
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
  // Edit mode works on a draft: nothing is stored until Save.
  const [draft, setDraft] = useState<DashboardSpec | null>(startEditing && item.mine ? item.spec : null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [gallery, setGallery] = useState(false);
  // Dashboard-wide filters: applied to every widget on screen, never stored.
  const [boardFilters, setBoardFilters] = useState<ThreadFilters>({});
  useEffect(() => {
    if (startEditing) clearEditOnOpen();
  }, [startEditing]);
  const [start, setStart] = useState(() => readStartPage());
  const isStart = start?.id === item.id;
  const setWidgets = (widgets: DashboardWidget[]) => setDraft((d) => (d ? { ...d, widgets } : d));
  const startEdit = () => {
    setError(null);
    setDraft(item.spec);
  };
  const cancelEdit = () => {
    setDraft(null);
    setEditingId(null);
    setGallery(false);
    setError(null);
  };
  const saveDraft = () => {
    if (!draft) return;
    void run(async () => {
      const parsed = parseDashboardSpec(draft);
      if (!parsed.ok) throw new Error('This dashboard is not valid.');
      await api.update(item.id, { spec: parsed.spec });
      await onChanged();
      setDraft(null);
      setEditingId(null);
      setGallery(false);
    });
  };
  const toggleStart = () => {
    const next = isStart ? null : { scope: item.mine ? ('mine' as const) : ('shared' as const), id: item.id };
    writeStartPage(next);
    setStart(next);
  };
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
      if (readStartPage()?.id === item.id) writeStartPage(null);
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
        {owned && !draft ? <button type="button" className="btn-primary" onClick={startEdit} disabled={busy}>Edit dashboard</button> : null}
        {owned && !renaming && !draft ? <button type="button" onClick={() => { setDraftTitle(item.title); setRenaming(true); }} disabled={busy}>Rename</button> : null}
        {!draft ? <button type="button" onClick={toggleStart} aria-pressed={isStart}>{isStart ? '★ Start page' : '☆ Use as my start page'}</button> : null}
        {!owned ? <button type="button" onClick={() => void duplicate()} disabled={busy}>Duplicate to My dashboards</button> : null}
        {admin && owned && !item.published ? <button type="button" onClick={() => void publish(true)} disabled={busy}>Publish</button> : null}
        {admin && item.published ? <button type="button" onClick={() => void publish(false)} disabled={busy}>Unpublish</button> : null}
        {owned && !confirming && !draft ? <button type="button" onClick={() => setConfirming(true)} disabled={busy}>Delete dashboard</button> : null}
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
      {state.status === 'ready' ? <BoardFilters rows={state.data} value={boardFilters} onChange={setBoardFilters} /> : null}
      {state.status === 'ready' ? (
        draft ? (
          <DashboardEditor
            spec={draft}
            setTheme={(theme) => setDraft((d) => (d ? { ...d, theme } : d))}
            boardFilters={boardFilters}
            rows={state.data}
            busy={busy}
            editingId={editingId}
            gallery={gallery}
            setEditingId={setEditingId}
            setGallery={setGallery}
            setWidgets={setWidgets}
            onSave={saveDraft}
            onCancel={cancelEdit}
          />
        ) : (
          <DashboardCanvas widgets={widgets} rows={state.data} theme={item.spec.theme} boardFilters={boardFilters} />
        )
      ) : null}
    </article>
  );
}

/** Repository and date range for the whole dashboard; a widget's own filter for the same field wins. */
function BoardFilters({ rows, value, onChange }: { rows: ThreadRow[]; value: ThreadFilters; onChange: (f: ThreadFilters) => void }) {
  const repos = [...new Set(rows.map((r) => r.thread.repo))].sort();
  const set = (key: 'repo' | 'from' | 'to', v: string) => {
    const next = { ...value };
    if (v) next[key] = v;
    else delete next[key];
    onChange(next);
  };
  const active = Object.keys(value).length > 0;
  return (
    <div className="filters-card board-filters">
      <form className="filters" aria-label="Dashboard filters" onSubmit={(e) => e.preventDefault()}>
        <label>
          Repository
          <select value={value.repo ?? ''} onChange={(e) => set('repo', e.target.value)}>
            <option value="">All</option>
            {repos.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </label>
        <label>
          From
          <input type="date" value={value.from ?? ''} onChange={(e) => set('from', e.target.value)} />
        </label>
        <label>
          To
          <input type="date" value={value.to ?? ''} onChange={(e) => set('to', e.target.value)} />
        </label>
        {active ? <button type="button" onClick={() => onChange({})}>Clear filters</button> : null}
      </form>
    </div>
  );
}

/** Grid spans of the sizes, used to snap a drag-resize to the nearest size. */
const SPAN: Record<WidgetSize, number> = { small: 3, medium: 4, large: 6, wide: 12 };
const nearestSize = (span: number): WidgetSize =>
  (Object.entries(SPAN) as [WidgetSize, number][]).reduce((best, [k, v]) => (Math.abs(v - span) < Math.abs(SPAN[best] - span) ? k : best), 'small' as WidgetSize);

function DashboardEditor({
  spec,
  setTheme,
  boardFilters,
  rows,
  busy,
  editingId,
  gallery,
  setEditingId,
  setGallery,
  setWidgets,
  onSave,
  onCancel,
}: {
  spec: DashboardSpec;
  setTheme: (theme: WidgetColor | undefined) => void;
  boardFilters: ThreadFilters;
  rows: ThreadRow[];
  busy: boolean;
  editingId: string | null;
  gallery: boolean;
  setEditingId: (id: string | null) => void;
  setGallery: (open: boolean) => void;
  setWidgets: (widgets: DashboardWidget[]) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const widgets = spec.widgets;
  const [dragId, setDragId] = useState<string | null>(null);
  const [resizing, setResizing] = useState<{ id: string; size: WidgetSize; tall: boolean } | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const full = widgets.length >= MAX_WIDGETS;
  const moveTo = (from: number, to: number) => {
    if (from === to || to < 0 || to >= widgets.length) return;
    const next = [...widgets];
    const [w] = next.splice(from, 1);
    next.splice(to, 0, w!);
    setWidgets(next);
  };
  const replace = (id: string, w: DashboardWidget) => setWidgets(widgets.map((x) => (x.id === id ? w : x)));
  const editing = widgets.find((w) => w.id === editingId) ?? null;
  const open = (id: string) => {
    setGallery(false);
    setEditingId(id);
  };
  /** Drag the corner: the width snaps to the nearest size, dragging down 80 px or more makes the widget tall. */
  const startResize = (e: React.PointerEvent, w: DashboardWidget) => {
    e.preventDefault();
    e.stopPropagation();
    const cell = (e.currentTarget as HTMLElement).closest('.widget-cell') as HTMLElement | null;
    const box = grid.current?.getBoundingClientRect();
    if (!cell || !box || box.width === 0) return;
    const start = cell.getBoundingClientRect();
    const col = box.width / 12;
    const tall0 = w.height === 'tall';
    let current = { id: w.id, size: widgetSize(w), tall: tall0 };
    setResizing(current);
    const move = (ev: PointerEvent) => {
      const span = Math.max(1, Math.round((ev.clientX - start.left) / col));
      const dy = ev.clientY - start.bottom;
      current = { id: w.id, size: nearestSize(span), tall: dy > 80 ? true : dy < -80 ? false : tall0 };
      setResizing(current);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setResizing(null);
      const next = { ...w, size: current.size } as DashboardWidget;
      if (current.tall) next.height = 'tall';
      else delete next.height;
      replace(w.id, next);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return (
    <div className="board-editor">
      <div className="board-editor-bar" role="toolbar" aria-label="Edit dashboard">
        <p className="panel-note">Click a widget to edit it. Drag it to move it, drag its corner to resize it. {widgets.length} of {MAX_WIDGETS} widgets.</p>
        <ColorPicker label="Theme" value={spec.theme ?? 'brand'} allowTheme={false} onChange={(c) => setTheme(c === 'brand' ? undefined : c)} />
        <button type="button" onClick={() => { setEditingId(null); setGallery(!gallery); }} disabled={busy || full} aria-expanded={gallery}>
          + Add widget
        </button>
        <button type="button" className="btn-primary" onClick={onSave} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
      {gallery && !full ? (
        <WidgetGallery
          rows={rows}
          taken={widgets.map((w) => w.id)}
          onClose={() => setGallery(false)}
          onPick={(w) => {
            setWidgets([...widgets, w]);
            setGallery(false);
            setEditingId(w.id);
          }}
        />
      ) : null}
      {editing ? (
        <WidgetEditor
          key={editing.id}
          widget={editing}
          rows={rows}
          theme={spec.theme}
          onCancel={() => setEditingId(null)}
          onApply={(w) => {
            replace(editing.id, w);
            setEditingId(null);
          }}
        />
      ) : null}
      <div ref={grid} className={`widget-grid is-editing wcolor-${spec.theme ?? 'brand'}`}>
        {widgets.map((w, i) => {
          const title = widgetTitle(w);
          const shown = resizing?.id === w.id ? ({ ...w, size: resizing.size, height: resizing.tall ? 'tall' : undefined } as DashboardWidget) : w;
          return (
            <div
              key={w.id}
              className={`${cellClass(shown)}${dragId === w.id ? ' is-dragging' : ''}${editingId === w.id ? ' is-selected' : ''}${resizing?.id === w.id ? ' is-resizing' : ''}`}
              draggable={!resizing}
              onDragStart={(e) => {
                setDragId(w.id);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', w.id);
              }}
              onDragEnd={() => setDragId(null)}
              onDragOver={(e) => {
                if (dragId && dragId !== w.id) e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                const from = widgets.findIndex((x) => x.id === dragId);
                if (from >= 0) moveTo(from, i);
                setDragId(null);
              }}
            >
              <div className="widget-tools" role="group" aria-label={`Arrange ${title}`}>
                <span className="widget-handle" aria-hidden="true" title="Drag to move">⠿</span>
                <button type="button" aria-label={`Move ${title} up`} disabled={busy || i === 0} onClick={() => moveTo(i, i - 1)}>↑</button>
                <button type="button" aria-label={`Move ${title} down`} disabled={busy || i === widgets.length - 1} onClick={() => moveTo(i, i + 1)}>↓</button>
                <select aria-label={`Size of ${title}`} value={widgetSize(w)} onChange={(e) => replace(w.id, { ...w, size: e.target.value as WidgetSize })} disabled={busy}>
                  {SIZE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
                <button type="button" aria-label={`Edit ${title}`} disabled={busy} onClick={() => open(w.id)}>Edit</button>
                <button type="button" aria-label={`Remove ${title}`} disabled={busy || widgets.length === 1} onClick={() => { if (editingId === w.id) setEditingId(null); setWidgets(widgets.filter((x) => x.id !== w.id)); }}>×</button>
              </div>
              {/* The whole card opens the editor; its links are inert while editing. */}
              <div className="widget-body" onClick={() => open(w.id)}>
                <div inert>
                  <WidgetView widget={w} rows={rows} boardFilters={boardFilters} />
                </div>
              </div>
              <span
                className="widget-resize"
                role="presentation"
                title="Drag to resize"
                onPointerDown={(e) => startResize(e, w)}
              />
              {resizing?.id === w.id ? <span className="widget-resize-label" aria-hidden="true">{SIZE_OPTIONS.find((o) => o.value === resizing.size)?.label}{resizing.tall ? ' · Tall' : ''}</span> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
