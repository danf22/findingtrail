import { useMemo, useRef } from 'react';
import { applyFilters, type Severity, type ThreadFilters, type ThreadRow } from '@findingtrail/domain';
import { useDataSource } from '../data/DataProvider';
import { SEVERITIES, SEVERITY_LABEL } from './labels';
import { useAsync } from './useAsync';
/** Live KPIs and severity distribution for the current filters. Clicking applies the matching filter. */
export function KpiStrip({ filters, onChange }: { filters: ThreadFilters; onChange: (patch: Partial<ThreadFilters>) => void }) {
  const source = useDataSource();
  // The distribution ignores the severity filter so every segment stays selectable.
  const { severity, ...rest } = filters;
  const key = JSON.stringify(rest);
  const { state } = useAsync(() => source.listAllThreadRows(rest), key);
  // Keep the previous figures while a new filter loads, so the strip does not flicker.
  const last = useRef<ThreadRow[] | null>(null);
  if (state.status === 'ready') last.current = state.data;
  const rows = last.current;
  const stats = useMemo(() => {
    if (!rows) return null;
    const counts = Object.fromEntries(SEVERITIES.map((s) => [s, 0])) as Record<Severity, number>;
    for (const r of rows) counts[r.thread.severity] += 1;
    const scoped = severity ? applyFilters(rows, { severity }) : rows;
    const open = scoped.filter((r) => r.thread.kind === 'inline' && !r.thread.resolved).length;
    const replied = scoped.filter((r) => r.thread.firstDevReplyAt).length;
    return {
      counts,
      total: scoped.length,
      open,
      replied,
      pct: scoped.length ? Math.round((replied / scoped.length) * 100) : 0,
      max: rows.length,
    };
  }, [rows, severity]);
  if (!stats) {
    return (
      <div className="kpi-strip" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => <span key={i} className="skeleton kpi-skeleton" />)}
        <span className="skeleton kpi-skeleton kpi-dist" />
      </div>
    );
  }
  const toggle = (s: Severity) => onChange({ severity: severity === s ? undefined : s });
  return (
    <section className="kpi-strip" aria-label="Key figures for the current filters">
      <div className="kpi">
        <span className="kpi-label">Threads</span>
        <span className="kpi-value num">{stats.total}</span>
      </div>
      <button type="button" className="kpi kpi-btn" aria-pressed={filters.resolved === false} onClick={() => onChange({ resolved: filters.resolved === false ? undefined : false })}>
        <span className="kpi-label">Open</span>
        <span className="kpi-value num">{stats.open}</span>
      </button>
      <div className="kpi kpi-hot">
        <span className="kpi-label">Critical + high</span>
        <span className="kpi-value num">{stats.counts.critical + stats.counts.high}</span>
        <span className="kpi-sub">
          <button type="button" className="kpi-mini sev-critical" aria-pressed={severity === 'critical'} onClick={() => toggle('critical')}>Critical {stats.counts.critical}</button>
          <button type="button" className="kpi-mini sev-high" aria-pressed={severity === 'high'} onClick={() => toggle('high')}>High {stats.counts.high}</button>
        </span>
      </div>
      <button type="button" className="kpi kpi-btn" aria-pressed={filters.hasDevReply === true} onClick={() => onChange({ hasDevReply: filters.hasDevReply === true ? undefined : true })}>
        <span className="kpi-label">With dev reply</span>
        <span className="kpi-value num">{stats.pct}%</span>
      </button>
      <div className="kpi kpi-dist">
        <span className="kpi-label">Severity distribution</span>
        <div className="dist" role="group" aria-label="Severity distribution">
          {stats.max === 0 ? <span className="dist-empty" /> : null}
          {SEVERITIES.filter((s) => stats.counts[s] > 0).map((s) => (
            <button
              key={s}
              type="button"
              className={`dist-seg dist-${s}`}
              style={{ flexGrow: stats.counts[s] }}
              aria-pressed={severity === s}
              title={`${SEVERITY_LABEL[s]}: ${stats.counts[s]}`}
              aria-label={`${SEVERITY_LABEL[s]}: ${stats.counts[s]}`}
              onClick={() => toggle(s)}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
