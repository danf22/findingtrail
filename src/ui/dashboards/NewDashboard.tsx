import { useState, type FormEvent } from 'react';
import { DASHBOARD_TEMPLATES, MAX_DASHBOARD_TITLE, type DashboardTemplate } from '@findingtrail/domain';
import type { DashboardsApi, SavedDashboard } from '../../data/types';

const messageOf = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Something went wrong. Try again.');

/** Creates a dashboard from a template; the caller opens it in edit mode. */
export function NewDashboard({ api, onCreated, onCancel }: { api: DashboardsApi; onCreated: (d: SavedDashboard) => void; onCancel: () => void }) {
  const [template, setTemplate] = useState<DashboardTemplate>(DASHBOARD_TEMPLATES[0]!);
  const [title, setTitle] = useState(DASHBOARD_TEMPLATES[0]!.title);
  const [titleTouched, setTitleTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pick = (t: DashboardTemplate) => {
    setTemplate(t);
    if (!titleTouched) setTitle(t.title);
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const name = title.trim();
    if (name.length < 1 || name.length > MAX_DASHBOARD_TITLE) {
      setError(`The title must have 1 to ${MAX_DASHBOARD_TITLE} characters.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onCreated(await api.create({ title: name, spec: template.spec }));
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  };
  return (
    <form className="panel new-board" aria-label="New dashboard" onSubmit={(e) => void submit(e)}>
      <h3>New dashboard</h3>
      <fieldset className="wizard-choices">
        <legend>Start from</legend>
        {DASHBOARD_TEMPLATES.map((t) => (
          <label key={t.id} className={`wizard-choice${template.id === t.id ? ' is-selected' : ''}`}>
            <input type="radio" name="board-template" checked={template.id === t.id} onChange={() => pick(t)} />
            <span>
              <strong>{t.id === 'overview' ? 'Copy of the Overview' : t.id === 'blank' ? 'Blank' : t.title}</strong>
              <span className="panel-note">{t.description} {t.spec.widgets.length} {t.spec.widgets.length === 1 ? 'widget' : 'widgets'}.</span>
            </span>
          </label>
        ))}
      </fieldset>
      <label>
        Dashboard title
        <input
          value={title}
          maxLength={MAX_DASHBOARD_TITLE}
          onChange={(e) => {
            setTitle(e.target.value);
            setTitleTouched(true);
          }}
        />
      </label>
      {error ? <p role="alert" className="status-error">{error}</p> : null}
      <div className="setup-actions">
        <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Creating…' : 'Create and edit'}</button>
        <button type="button" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}
