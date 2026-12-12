import type { ReactNode } from 'react';
import { useMemo } from 'react';
import {
  computeWidget,
  widgetSize,
  type DashboardWidget,
  type KpiMetric,
  type ThreadRow,
  type WidgetResult,
} from '@findingtrail/domain';
import { BarList, TrendChart } from '../charts';
import { formatDuration } from '../format';
import { SEVERITY_LABEL, toolLabel, typeLabel } from '../labels';
import { listHref } from '../router';

const KPI_LABEL: Record<KpiMetric, string> = {
  threads: 'Threads',
  open: 'Open threads',
  with_reply_pct: 'With dev reply',
  resolved_pct: 'Resolved',
  median_first_reply: 'Median time to first reply',
  median_resolution: 'Median time to resolution',
  merged_with_open: 'Merged PRs with open finding',
};
const pct = (n: number | null) => (n === null ? '—' : `${Math.round(n * 1000) / 10}%`);

/** The title shown for a widget: its own title, or a default derived from its type and options. */
export function widgetTitle(w: DashboardWidget): string {
  if (w.title) return w.title;
  switch (w.type) {
    case 'kpi':
      return KPI_LABEL[w.metric];
    case 'breakdown':
      return `By ${w.by}`;
    case 'trend':
      return 'Weekly trend';
    case 'top_table':
      return w.by === 'repo' ? 'Top repositories' : 'Top developers';
    case 'backlog_age':
      return 'Backlog age';
    case 'false_positive_rate':
      return 'False-positive rate';
    case 'response_time':
      return `${w.metric === 'first_reply' ? 'Time to first reply' : 'Time to resolution'} by ${w.group_by}`;
    case 'merged_open':
      return 'Merged PRs with open finding';
  }
}

const keyLabel = (by: string) => (k: string) =>
  by === 'tool' ? toolLabel(k) : by === 'type' ? typeLabel(k) : by === 'severity' ? (SEVERITY_LABEL[k as keyof typeof SEVERITY_LABEL] ?? k) : k;

function Kpi({ title, result }: { title: string; result: Extract<WidgetResult, { kind: 'kpi' }> }) {
  const value = result.value === null ? '—' : result.unit === 'pct' ? `${result.value}%` : result.unit === 'ms' ? formatDuration(result.value) : String(result.value);
  const detail = result.unit === 'count' ? undefined : `${result.count} threads`;
  return (
    <section className="card widget-kpi" aria-label={title}>
      <a href={listHref(result.drillDown)} aria-label={`${title}: ${value}${detail ? ` (${detail})` : ''}`}>
        <span>{title}</span>
        <span className="value">{value}</span>
        {detail ? <span className="muted">{detail}</span> : null}
      </a>
    </section>
  );
}

function Panel({ title, children, wide }: { title: string; children: ReactNode; wide?: boolean }) {
  return (
    <section className={wide ? 'panel panel-wide' : 'panel'} aria-label={title}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function Body({ title, result }: { title: string; result: WidgetResult }) {
  switch (result.kind) {
    case 'kpi':
      return <Kpi title={title} result={result} />;
    case 'buckets':
      return (
        <BarList
          title={title}
          buckets={result.buckets}
          label={keyLabel(result.by)}
          color={result.by === 'severity' ? (k) => `var(--sev-${k in SEVERITY_LABEL ? k : 'unknown'})` : undefined}
        />
      );
    case 'trend':
      return <TrendChart title={title} buckets={result.buckets} />;
    case 'table':
      return (
        <Panel title={title}>
          {result.rows.length === 0 ? (
            <p className="panel-note">No data.</p>
          ) : (
            <table className="mini-table">
              <thead>
                <tr><th>{result.by === 'repo' ? 'Repository' : 'Developer'}</th><th>{result.by === 'repo' ? 'Open threads' : 'Threads'}</th></tr>
              </thead>
              <tbody>
                {result.rows.map((b) => (
                  <tr key={b.key}>
                    <td>{b.key}</td>
                    <td className="num"><a href={listHref(b.drillDown)}>{b.count}</a></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      );
    case 'matrix':
      return (
        <Panel title={title}>
          {result.total === 0 ? (
            <p className="panel-note">No data.</p>
          ) : (
            <table className="mini-table heat-matrix">
              <thead>
                <tr>
                  <th>Age (days)</th>
                  {result.severities.map((s) => <th key={s}>{SEVERITY_LABEL[s]}</th>)}
                </tr>
              </thead>
              <tbody>
                {result.ages.map((age) => (
                  <tr key={age}>
                    <th scope="row">{age}</th>
                    {result.severities.map((s) => {
                      const cell = result.cells.find((c) => c.age === age && c.severity === s);
                      return (
                        <td key={s} className="num">
                          {cell && cell.count > 0 ? (
                            <a
                              className={`heat sev-${s}`}
                              href={listHref(cell.drillDown)}
                              aria-label={`${age} days, ${SEVERITY_LABEL[s]}: ${cell.count}`}
                            >
                              {cell.count}
                            </a>
                          ) : (
                            <span className="muted">0</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      );
    case 'rates':
      return (
        <Panel title={title}>
          {result.rows.length === 0 ? (
            <p className="panel-note">No data.</p>
          ) : (
            <table className="mini-table">
              <thead>
                <tr><th>Scanner</th><th>Classified</th><th>False positives</th></tr>
              </thead>
              <tbody>
                {result.rows.map((r) => (
                  <tr key={r.tool}>
                    <td>{toolLabel(r.tool)}</td>
                    <td className="num">{r.classified} of {r.threads}</td>
                    <td className="num">
                      {r.rate === null ? '—' : <a href={listHref(r.drillDown)} aria-label={`${toolLabel(r.tool)} false positives: ${pct(r.rate)} (${r.falsePositives})`}>{pct(r.rate)}</a>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      );
    case 'times':
      return (
        <Panel title={title}>
          {result.rows.length === 0 ? (
            <p className="panel-note">No data.</p>
          ) : (
            <table className="mini-table">
              <thead>
                <tr><th>{result.groupBy === 'tool' ? 'Scanner' : result.groupBy === 'repo' ? 'Repository' : 'Severity'}</th><th>Median</th><th>Threads</th></tr>
              </thead>
              <tbody>
                {result.rows.map((r) => (
                  <tr key={r.key}>
                    <td>{keyLabel(result.groupBy)(r.key)}</td>
                    <td className="num">{formatDuration(r.medianMs)}</td>
                    <td className="num"><a href={listHref(r.drillDown)}>{r.count}</a></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      );
    case 'merged':
      return (
        <Panel title={title}>
          <p className="panel-note"><a href={listHref(result.drillDown)}>{result.count} threads</a></p>
          {result.prs.length === 0 ? null : (
            <table className="mini-table">
              <thead>
                <tr><th>Pull request</th><th>Open threads</th></tr>
              </thead>
              <tbody>
                {result.prs.map((p) => (
                  <tr key={`${p.repo}#${p.number}`}>
                    <td><a href={listHref(p.drillDown)}>{p.repo} #{p.number}</a></td>
                    <td className="num">{p.openThreads} open</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      );
  }
}

export function WidgetView({ widget, rows }: { widget: DashboardWidget; rows: ThreadRow[] }) {
  const result = useMemo(() => computeWidget(widget, rows, { now: new Date() }), [widget, rows]);
  return <Body title={widgetTitle(widget)} result={result} />;
}

/** The widget grid used by saved dashboards and the chat preview. */
export function DashboardCanvas({ widgets, rows }: { widgets: DashboardWidget[]; rows: ThreadRow[] }) {
  return (
    <div className="widget-grid">
      {widgets.map((w) => (
        <div key={w.id} className={`widget-cell widget-${w.type} size-${widgetSize(w)}`}>
          <WidgetView widget={w} rows={rows} />
        </div>
      ))}
    </div>
  );
}

