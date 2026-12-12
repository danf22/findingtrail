import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { DashboardDraft, ThreadRow } from '@findingtrail/domain';
import { useDataSource } from '../../data/DataProvider';
import { DashboardCanvas } from '../dashboards/WidgetView';
import { boardHref } from '../router';

type Save = { status: 'idle' } | { status: 'saving' } | { status: 'saved' } | { status: 'error'; message: string };

/** Live preview of a dashboard the assistant proposed. Nothing is written until the user clicks Save to Metrics. */
export function DashboardPreview({ draft, onRefine }: { draft: DashboardDraft; onRefine: () => void }) {
  const source = useDataSource();
  const api = source.dashboards;
  const [rows, setRows] = useState<ThreadRow[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [save, setSave] = useState<Save>({ status: 'idle' });
  // The chat panel is narrow: the full-size view shows the dashboard with the layout it gets on Metrics.
  const [full, setFull] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!full) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setFull(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [full]);
  const closeFull = () => {
    setFull(false);
    openerRef.current?.focus();
  };

  useEffect(() => {
    let live = true;
    setRows(null);
    setLoadFailed(false);
    source.listAllThreadRows().then(
      (r) => live && setRows(r),
      () => live && setLoadFailed(true),
    );
    return () => {
      live = false;
    };
  }, [source]);

  // A new draft starts unsaved.
  useEffect(() => setSave({ status: 'idle' }), [draft]);

  async function saveToMetrics() {
    if (!api || save.status === 'saving' || save.status === 'saved') return;
    setSave({ status: 'saving' });
    try {
      await api.create(draft);
      setSave({ status: 'saved' });
    } catch (e) {
      setSave({ status: 'error', message: e instanceof Error && e.message ? e.message : 'Could not save the dashboard.' });
    }
  }

  return (
    <section className="chat-preview" aria-label={`Dashboard preview: ${draft.title}`}>
      <header className="chat-preview-head">
        <h4>{draft.title}</h4>
        <span className="badge-sample">Preview{api?.sample ? ' · Sample' : ''}</span>
      </header>
      <div className="chat-preview-body">
        {loadFailed ? (
          <p className="panel-note" role="alert">Could not load the data for the preview.</p>
        ) : rows ? (
          <DashboardCanvas widgets={draft.spec.widgets} rows={rows} theme={draft.spec.theme} />
        ) : (
          <p className="panel-note">Loading preview…</p>
        )}
      </div>
      <div className="chat-preview-actions">
        {api && save.status !== 'saved' ? (
          <button type="button" className="btn-primary" onClick={() => void saveToMetrics()} disabled={save.status === 'saving'}>
            {save.status === 'saving' ? 'Saving…' : 'Save to Metrics'}
          </button>
        ) : null}
        {save.status === 'saved' ? (
          <span role="status">
            Saved. <a href={boardHref('mine')}>Open My dashboards</a>
          </span>
        ) : null}
        <button type="button" onClick={onRefine}>Refine</button>
        <button type="button" ref={openerRef} onClick={() => setFull(true)} disabled={!rows}>View full size</button>
      </div>
      {full && rows
        ? createPortal(
            <div className="board-fullview" role="dialog" aria-modal="true" aria-label={`Full-size preview: ${draft.title}`}>
              <div className="board-fullview-inner">
                <header className="board-fullview-head">
                  <div>
                    <p className="report-kicker">Preview · not saved yet</p>
                    <h2>{draft.title}</h2>
                  </div>
                  <div className="setup-actions">
                    {api && save.status !== 'saved' ? (
                      <button type="button" className="btn-primary" onClick={() => void saveToMetrics()} disabled={save.status === 'saving'}>
                        {save.status === 'saving' ? 'Saving…' : 'Save to Metrics'}
                      </button>
                    ) : null}
                    {save.status === 'saved' ? <a href={boardHref('mine')} onClick={closeFull}>Saved. Open My dashboards</a> : null}
                    <button type="button" ref={closeRef} onClick={closeFull}>Close</button>
                  </div>
                </header>
                <DashboardCanvas widgets={draft.spec.widgets} rows={rows} theme={draft.spec.theme} />
              </div>
            </div>,
            document.body,
          )
        : null}
      {save.status === 'error' ? <p className="chat-preview-error" role="alert">{save.message}</p> : null}
    </section>
  );
}
