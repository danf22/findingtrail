import type { ReactNode } from 'react';
import { useMemo } from 'react';
import {
  computeWidget,
  TREND_WEEKS,
  widgetChart,
  widgetSize,
  type DashboardSpec,
  type DashboardWidget,
  formatCost,
  type ThreadFilters,
  type KpiMetric,
  type ThreadRow,
  type WidgetResult,
} from '@findingtrail/domain';
import { BarList, DonutChart, Sparkline, TrendChart } from '../charts';
import { useCostSettings } from '../useCostSettings';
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
    case 'false_positive_cost':
      return 'Time lost to false positives';
  }
}

const keyLabel = (by: string) => (k: string) =>
  by === 'tool' ? toolLabel(k) : by === 'type' ? typeLabel(k) : by === 'severity' ? (SEVERITY_LABEL[k as keyof typeof SEVERITY_LABEL] ?? k) : k;

function Kpi({ title, result, spark }: { title: string; result: Extract<WidgetResult, { kind: 'kpi' }>; spark?: number[] }) {
  const value = result.value === null ? '—' : result.unit === 'pct' ? `${result.value}%` : result.unit === 'ms' ? formatDuration(result.value) : String(result.value);
  const detail = result.unit === 'count' ? undefined : `${result.count} threads`;
  return (
    <section className="card widget-kpi" aria-label={title}>
      <a href={listHref(result.drillDown)} aria-label={`${title}: ${value}${detail ? ` (${detail})` : ''}`}>
        <span>{title}</span>
        <span className="value">{value}</span>
        {detail ? <span className="muted">{detail}</span> : null}
        {spark ? <Sparkline values={spark} /> : null}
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

function Body({ title, result, chart, spark }: { title: string; result: WidgetResult; chart: string | null; spark?: number[] }) {
  switch (result.kind) {
    case 'kpi':
      return <Kpi title={title} result={result} spark={chart === 'sparkline' ? spark : undefined} />;
    case 'buckets': {
      const color = result.by === 'severity' ? (k: string) => `var(--sev-${k in SEVERITY_LABEL ? k : 'unknown'})` : undefined;
      if (chart === 'donut' || chart === 'pie') {
        return <DonutChart title={title} buckets={result.buckets} label={keyLabel(result.by)} color={color} pie={chart === 'pie'} />;
      }
      return <BarList title={title} buckets={result.buckets} label={keyLabel(result.by)} color={color} />;
    }
    case 'trend':
      return <TrendChart title={title} buckets={result.buckets} variant={chart === 'line' || chart === 'columns' ? chart : 'area'} />;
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
    case 'cost': {
      const { settings, tools, total } = result.summary;
      return (
        <Panel title={title}>
          <p className="cost-total">
            <span className="cost-hours">{total.hours} h</span>
            <span className="cost-money">{formatCost(total.cost, settings.currency)}</span>
          </p>
          <p className="panel-note">
            {total.falsePositives} false positives × {settings.minutesPerFalsePositive} min at {formatCost(settings.hourlyRate, settings.currency)}/h. An estimate from the assumptions in Admin.
          </p>
          {tools.length === 0 ? null : (
            <table className="mini-table">
              <thead>
                <tr><th>Scanner</th><th>False positives</th><th>Hours</th><th>Cost</th></tr>
              </thead>
              <tbody>
                {tools.map((t) => (
                  <tr key={t.tool}>
                    <td>{toolLabel(t.tool)}</td>
                    <td className="num">{t.falsePositives ? <a href={listHref(t.drillDown)}>{t.falsePositives}</a> : 0} <span className="muted">of {t.classified}</span></td>
                    <td className="num">{t.hours}</td>
                    <td className="num"><span className="money">{formatCost(t.cost, settings.currency)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      );
    }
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

/**
 * Dashboard-wide filters apply to every widget; a filter the widget sets itself wins, so a widget pinned to one
 * repository keeps showing that repository.
 */
export const withBoardFilters = (w: DashboardWidget, board: ThreadFilters | undefined): DashboardWidget =>
  board && Object.keys(board).length ? ({ ...w, filters: { ...board, ...w.filters } } as DashboardWidget) : w;
export function WidgetView({ widget, rows, boardFilters }: { widget: DashboardWidget; rows: ThreadRow[]; boardFilters?: ThreadFilters }) {
  const chart = widgetChart(widget);
  const effective = useMemo(() => withBoardFilters(widget, boardFilters), [widget, boardFilters]);
  const cost = useCostSettings();
  const result = useMemo(() => computeWidget(effective, rows, { now: new Date(), cost }), [effective, rows, cost]);
  // A sparkline is the same filters' weekly trend.
  const spark = useMemo(() => {
    if (widget.type !== 'kpi' || chart !== 'sparkline') return undefined;
    const t = computeWidget({ id: 'spark', type: 'trend', weeks: TREND_WEEKS.default, filters: effective.filters }, rows, { now: new Date() });
    return t.kind === 'trend' ? t.buckets.map((b) => b.count) : undefined;
  }, [widget.type, chart, effective, rows]);
  return <Body title={widgetTitle(widget)} result={result} chart={chart} spark={spark} />;
}
/** CSS classes of a widget cell: width, height and accent colour. */
export const cellClass = (w: DashboardWidget) =>
  `widget-cell widget-${w.type} size-${widgetSize(w)}${w.height === 'tall' ? ' height-tall' : ''}${w.color ? ` wcolor-${w.color}` : ''}`;
/** The widget grid used by saved dashboards and the chat preview. */
export function DashboardCanvas({ widgets, rows, theme, boardFilters }: { widgets: DashboardWidget[]; rows: ThreadRow[]; theme?: DashboardSpec['theme']; boardFilters?: ThreadFilters }) {
  return (
    <div className={`widget-grid wcolor-${theme ?? 'brand'}`}>
      {widgets.map((w) => (
        <div key={w.id} className={cellClass(w)}>
          <WidgetView widget={w} rows={rows} boardFilters={boardFilters} />
        </div>
      ))}
    </div>
  );
}
