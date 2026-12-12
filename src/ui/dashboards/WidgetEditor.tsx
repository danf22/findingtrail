import { useMemo, useState } from 'react';
import {
  MAX_WIDGET_TITLE,
  parseDashboardSpec,
  WIDGET_CHARTS,
  widgetChart,
  widgetSize,
  type ChartStyle,
  type DashboardWidget,
  type Severity,
  type ThreadFilters,
  type ThreadRow,
  type WidgetColor,
  type WidgetType,
} from '@findingtrail/domain';
import { SEVERITIES, SEVERITY_LABEL, toolLabel } from '../labels';
import { cellClass, WidgetView, widgetTitle } from './WidgetView';
import {
  BREAKDOWN_OPTIONS,
  KPI_OPTIONS,
  LIMITS,
  CHART_LABEL,
  COLOR_OPTIONS,
  HEIGHT_OPTIONS,
  RESPONSE_GROUP_OPTIONS,
  RESPONSE_METRIC_OPTIONS,
  SIZE_OPTIONS,
  TOP_OPTIONS,
  WIDGET_INFO,
} from './widgetMeta';

/** Filter keys the editor offers; the spec accepts more (set by the assistant), and those are kept as they are. */
const EDITABLE_FILTERS = ['repo', 'tool', 'severity', 'from', 'to'] as const;

function Select<T extends string>({ label, value, options, onChange }: { label: string; value: T | ''; options: { value: T; label: string }[]; onChange: (v: T | '') => void; }) {
  return (
    <label>
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value as T | '')}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}
function NumberField({ label, value, range, onChange }: { label: string; value: number; range: { min: number; max: number }; onChange: (v: number) => void }) {
  return (
    <label>
      {label} ({range.min}-{range.max})
      <input
        type="number"
        min={range.min}
        max={range.max}
        value={value}
        onChange={(e) => {
          const n = Math.round(Number(e.target.value));
          if (Number.isFinite(n)) onChange(Math.min(range.max, Math.max(range.min, n)));
        }}
      />
    </label>
  );
}

/**
 * Side panel to change one widget: title, size, its own options and the filters, with a live preview computed from
 * the rows the user can read. Nothing changes on the dashboard until Apply.
 */
/** Accent swatches; "Theme" (no colour) follows the dashboard theme. */
export function ColorPicker({ label, value, onChange, allowTheme = true }: { label: string; value: WidgetColor | undefined; onChange: (c: WidgetColor | undefined) => void; allowTheme?: boolean }) {
  return (
    <fieldset className="color-picker">
      <legend>{label}</legend>
      {allowTheme ? (
        <label className={`color-swatch swatch-theme${value === undefined ? ' is-selected' : ''}`} title="Dashboard theme">
          <input type="radio" name={`${label}-color`} checked={value === undefined} onChange={() => onChange(undefined)} />
          <span className="sr-only">Dashboard theme</span>
        </label>
      ) : null}
      {COLOR_OPTIONS.map((c) => (
        <label key={c.value} className={`color-swatch wcolor-${c.value}${value === c.value ? ' is-selected' : ''}`} title={c.label}>
          <input type="radio" name={`${label}-color`} checked={value === c.value} onChange={() => onChange(c.value)} />
          <span className="sr-only">{c.label}</span>
        </label>
      ))}
    </fieldset>
  );
}

export function WidgetEditor({
  widget,
  rows,
  onApply,
  onCancel,
  theme,
}: {
  widget: DashboardWidget;
  rows: ThreadRow[];
  /** Dashboard theme, for the preview of a widget without its own colour. */
  theme?: WidgetColor;
  onApply: (w: DashboardWidget) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<DashboardWidget>(widget);
  const [error, setError] = useState<string | null>(null);
  const repos = useMemo(() => [...new Set(rows.map((r) => r.thread.repo))].sort(), [rows]);
  const tools = useMemo(() => [...new Set(rows.map((r) => r.thread.tool))].sort(), [rows]);
  const set = (patch: Partial<DashboardWidget>) => setDraft((d) => ({ ...d, ...patch }) as DashboardWidget);
  const setFilter = (key: (typeof EDITABLE_FILTERS)[number], value: string) =>
    setDraft((d) => {
      const filters: ThreadFilters = { ...d.filters };
      if (value) (filters as Record<string, unknown>)[key] = value;
      else delete filters[key];
      return { ...d, filters } as DashboardWidget;
    });
  const apply = () => {
    const clean = { ...draft, title: draft.title?.trim() || undefined } as DashboardWidget;
    if (!clean.title) delete clean.title;
    const parsed = parseDashboardSpec({ version: 1, widgets: [clean] });
    if (!parsed.ok) {
      setError(parsed.message.replace(/^widgets\[0\] \([a-z_]+\): /, ''));
      return;
    }
    onApply(parsed.spec.widgets[0]!);
  };
  const f = draft.filters;
  const styles = (WIDGET_CHARTS as Partial<Record<WidgetType, readonly ChartStyle[]>>)[draft.type];
  return (
    <aside className="widget-editor" aria-label={`Edit ${widgetTitle(widget)}`}>
      <div className="widget-editor-form">
        <h4>Edit widget <span className="muted">· {WIDGET_INFO[draft.type].label}</span></h4>
        <label>
          Title
          <input value={draft.title ?? ''} maxLength={MAX_WIDGET_TITLE} placeholder={widgetTitle({ ...draft, title: undefined } as DashboardWidget)} onChange={(e) => set({ title: e.target.value })} />
        </label>
        {styles ? (
          <fieldset className="chart-picker">
            <legend>Style</legend>
            {styles.map((c) => (
              <label key={c} className={widgetChart(draft) === c ? 'is-selected' : ''}>
                <input type="radio" name="widget-chart" checked={widgetChart(draft) === c} onChange={() => set({ chart: c })} />
                {CHART_LABEL[c]}
              </label>
            ))}
          </fieldset>
        ) : null}
        <ColorPicker label="Color" value={draft.color} onChange={(color) => set({ color })} />
        <div className="widget-editor-dates">
          <Select label="Width" value={widgetSize(draft)} options={SIZE_OPTIONS} onChange={(v) => set({ size: v || undefined })} />
          <Select label="Height" value={draft.height ?? 'normal'} options={HEIGHT_OPTIONS} onChange={(v) => set({ height: v === 'tall' ? 'tall' : undefined })} />
        </div>
        {draft.type === 'kpi' ? <Select label="Number" value={draft.metric} options={KPI_OPTIONS} onChange={(v) => v && set({ metric: v })} /> : null}
        {draft.type === 'breakdown' ? (
          <>
            <Select label="Group by" value={draft.by} options={BREAKDOWN_OPTIONS} onChange={(v) => v && set({ by: v })} />
            <NumberField label="Bars" value={draft.limit} range={LIMITS.breakdown} onChange={(limit) => set({ limit })} />
          </>
        ) : null}
        {draft.type === 'top_table' ? (
          <>
            <Select label="List" value={draft.by} options={TOP_OPTIONS} onChange={(v) => v && set({ by: v })} />
            <NumberField label="Rows" value={draft.limit} range={LIMITS.top_table} onChange={(limit) => set({ limit })} />
          </>
        ) : null}
        {draft.type === 'trend' ? <NumberField label="Weeks" value={draft.weeks} range={LIMITS.weeks} onChange={(weeks) => set({ weeks })} /> : null}
        {draft.type === 'merged_open' ? <NumberField label="Pull requests" value={draft.limit} range={LIMITS.merged_open} onChange={(limit) => set({ limit })} /> : null}
        {draft.type === 'response_time' ? (
          <>
            <Select label="Measure" value={draft.metric} options={RESPONSE_METRIC_OPTIONS} onChange={(v) => v && set({ metric: v })} />
            <Select label="Group by" value={draft.group_by} options={RESPONSE_GROUP_OPTIONS} onChange={(v) => v && set({ group_by: v })} />
          </>
        ) : null}
        <fieldset className="widget-editor-filters">
          <legend>Only count findings from</legend>
          <label>
            Repository
            <select value={f.repo ?? ''} onChange={(e) => setFilter('repo', e.target.value)}>
              <option value="">All repositories</option>
              {(f.repo && !repos.includes(f.repo) ? [f.repo, ...repos] : repos).map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>
          <label>
            Tool
            <select value={f.tool ?? ''} onChange={(e) => setFilter('tool', e.target.value)}>
              <option value="">All tools</option>
              {(f.tool && !tools.includes(f.tool) ? [f.tool, ...tools] : tools).map((t) => <option key={t} value={t}>{toolLabel(t)}</option>)}
            </select>
          </label>
          <label>
            Severity
            <select value={f.severity ?? ''} onChange={(e) => setFilter('severity', e.target.value)}>
              <option value="">All severities</option>
              {SEVERITIES.map((s: Severity) => <option key={s} value={s}>{SEVERITY_LABEL[s]}</option>)}
            </select>
          </label>
          <div className="widget-editor-dates">
            <label>
              From
              <input type="date" value={f.from ?? ''} onChange={(e) => setFilter('from', e.target.value)} />
            </label>
            <label>
              To
              <input type="date" value={f.to ?? ''} onChange={(e) => setFilter('to', e.target.value)} />
            </label>
          </div>
        </fieldset>
        {error ? <p role="alert" className="status-error">{error}</p> : null}
        <div className="widget-editor-actions">
          <button type="button" className="btn-primary" onClick={apply}>Apply</button>
          <button type="button" onClick={onCancel}>Cancel</button>
        </div>
      </div>
      <div className="widget-editor-preview" aria-label="Preview">
        <p className="panel-note">Preview with your data</p>
        <div className={`widget-grid wcolor-${theme ?? 'brand'}`}>
          <div className={`${cellClass(draft)} size-wide`}>
            <WidgetView widget={draft} rows={rows} />
          </div>
        </div>
      </div>
    </aside>
  );
}
