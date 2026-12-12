import {
  aggregateSnapshots,
  applyFilters,
  buildToolAggregates,
  computeWidget,
  DEFAULT_COST,
  EFFECTIVENESS_GUIDE,
  falsePositiveCost,
  formatCost,
  topRepos,
  type Aggregate,
  type Bucket,
  type CostSummary,
  type InsightsRun,
  type KpiMetric,
  type ThreadFilters,
  type ThreadRow,
  type ToolAggregate,
} from '@findingtrail/domain';
import { useEffect } from 'react';
import { useDataSource } from '../data/DataProvider';
import { TrendChart } from './charts';
import { formatDuration } from './format';
import { formatDate, formatDateTime, SEVERITY_LABEL, toolLabel, typeLabel } from './labels';
import { insightsHref, listHref, navigate, reportHref, threadHref } from './router';
import { EmptyState, ErrorState, Loading } from './states';
import { useAsync } from './useAsync';

interface ReportData {
  agg: Aggregate;
  kpi: Record<'open' | 'critical' | 'high' | 'merged', number>;
  cost: CostSummary;
  tools: ToolAggregate[];
  run: InsightsRun | null;
  repos: string[];
  riskRepos: Bucket[];
  oldest: ThreadRow[];
}
const EFFECT_LABEL = new Map(EFFECTIVENESS_GUIDE.map((g) => [g.value as string, g.label]));
const pct = (n: number | null) => (n === null ? '—' : `${Math.round(n * 1000) / 10}%`);
const scopeText = (f: ThreadFilters) =>
  [f.repo ?? 'All repositories', f.from || f.to ? `${f.from ?? 'start'} to ${f.to ?? 'today'}` : 'all time'].join(' · ');

function count(rows: ThreadRow[], metric: KpiMetric, filters: ThreadFilters): number {
  const r = computeWidget({ id: 'k', type: 'kpi', metric, filters }, rows, { now: new Date() });
  return r.kind === 'kpi' && typeof r.value === 'number' ? r.value : 0;
}
/** Newest analysis with a report, preferring one made for exactly this scope. */
function latestReport(runs: InsightsRun[], f: ThreadFilters): InsightsRun | null {
  const ok = runs.filter((r) => r.kind === 'insights' && (r.status === 'succeeded' || r.status === 'partial') && r.report);
  const same = (r: InsightsRun) => (r.filters.repo ?? '') === (f.repo ?? '') && (r.filters.from ?? '') === (f.from ?? '') && (r.filters.to ?? '') === (f.to ?? '');
  return ok.find(same) ?? ok[0] ?? null;
}

/**
 * One-page executive summary for the chosen scope, laid out for printing: "Save as PDF" in the print dialog
 * produces the file. Every number is computed in the browser from the rows the reader can see.
 */
export function Report({ filters }: { filters: ThreadFilters }) {
  const source = useDataSource();
  const range: ThreadFilters = { repo: filters.repo, from: filters.from, to: filters.to };
  for (const k of Object.keys(range) as (keyof ThreadFilters)[]) if (!range[k]) delete range[k];
  const { state, retry } = useAsync<ReportData>(async () => {
    const [snapshots, rows, runs, config] = await Promise.all([
      source.getSnapshots({ repo: range.repo }),
      source.listAllThreadRows(),
      source.listInsightsRuns(),
      source.getAppConfig().catch(() => ({ demoMode: false, cost: DEFAULT_COST })),
    ]);
    const openOf = (severity?: 'critical' | 'high') => count(rows, 'open', { ...range, ...(severity ? { severity } : {}) });
    const oldest = applyFilters(rows, { ...range, findingsOnly: true, resolved: false })
      .filter((r) => r.thread.severity === 'critical' || r.thread.severity === 'high')
      .sort((a, b) => a.thread.createdAt.localeCompare(b.thread.createdAt))
      .slice(0, 5);
    return {
      agg: aggregateSnapshots(snapshots, range),
      kpi: { open: openOf(), critical: openOf('critical'), high: openOf('high'), merged: count(rows, 'merged_with_open', range) },
      cost: falsePositiveCost(rows, config.cost ?? DEFAULT_COST, range),
      tools: buildToolAggregates(rows, range),
      run: latestReport(runs, range),
      repos: [...new Set(rows.map((r) => r.thread.repo))].sort(),
      riskRepos: topRepos(rows, { ...range, severity: 'critical' }, 5),
      oldest,
    };
  }, JSON.stringify(range));
  const set = (patch: Partial<ThreadFilters>) => {
    const next = { ...range, ...patch };
    for (const k of Object.keys(next) as (keyof ThreadFilters)[]) if (!next[k]) delete next[k];
    navigate(reportHref(next), true);
  };
  usePrintInLightTheme();
  return (
    <section className="report" aria-labelledby="report-title">
      <div className="report-actions">
        <a href={insightsHref(range)}>← Back to Insights</a>
        <form className="filters" aria-label="Report scope" onSubmit={(e) => e.preventDefault()}>
          <label>
            Repository
            <select value={range.repo ?? ''} onChange={(e) => set({ repo: e.target.value || undefined })}>
              <option value="">All</option>
              {(state.status === 'ready' ? state.data.repos : range.repo ? [range.repo] : []).map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>
          <label>
            From
            <input type="date" value={range.from ?? ''} onChange={(e) => set({ from: e.target.value || undefined })} />
          </label>
          <label>
            To
            <input type="date" value={range.to ?? ''} onChange={(e) => set({ to: e.target.value || undefined })} />
          </label>
        </form>
        <button type="button" className="btn-primary" onClick={() => window.print()} disabled={state.status !== 'ready'}>Download PDF</button>
        <p className="panel-note">Opens the print dialog: choose “Save as PDF” as the destination.</p>
      </div>
      {state.status === 'loading' ? <Loading label="Preparing the report…" cards={4} rows={3} /> : null}
      {state.status === 'error' ? <ErrorState message="Could not build the report." retry={retry} /> : null}
      {state.status === 'ready' ? <ReportBody data={state.data} range={range} /> : null}
    </section>
  );
}

function ReportBody({ data, range }: { data: ReportData; range: ThreadFilters }) {
  const { agg, kpi, cost, tools, run, riskRepos, oldest } = data;
  if (agg.total.count === 0) return <EmptyState message="No findings in this scope." />;
  const insight = new Map((run?.report?.tools ?? []).map((t) => [t.tool, t]));
  const costOf = new Map(cost.tools.map((t) => [t.tool, t]));
  return (
    <article className="report-page">
      <header className="report-head">
        <div>
          <p className="report-kicker">FindingTrail · Executive report</p>
          <h2 id="report-title">Security findings on pull requests</h2>
          <p className="muted">{scopeText(range)} · Generated {formatDateTime(new Date().toISOString())}</p>
        </div>
      </header>

      <section className="report-kpis" aria-label="Key numbers">
        <Kpi label="Findings" value={String(agg.total.count)} href={listHref(agg.total.drillDown)} />
        <Kpi label="Open" value={String(kpi.open)} detail={`${kpi.critical} critical · ${kpi.high} high`} href={listHref({ ...range, findingsOnly: true, resolved: false })} />
        <Kpi label="With dev reply" value={`${agg.withReply.pct}%`} detail={`${agg.withReply.count} threads`} href={listHref(agg.withReply.drillDown)} />
        <Kpi label="Median first reply" value={formatDuration(agg.medianReply.medianMs)} href={listHref(agg.medianReply.drillDown)} />
        <Kpi label="Median resolution" value={formatDuration(agg.medianResolution.medianMs)} href={listHref(agg.medianResolution.drillDown)} />
        <Kpi label="Merged with open finding" value={String(kpi.merged)} href={listHref({ ...range, findingsOnly: true, mergedWithOpenFinding: true })} />
        <Kpi
          label="Time lost to false positives"
          value={`${cost.total.hours} h`}
          detail={`${formatCost(cost.total.cost, cost.settings.currency)} (estimate)`}
          href={listHref({ ...range, findingsOnly: true, classification: 'false_positive' })}
        />
      </section>

      {run?.report ? (
        <section className="report-section" aria-label="Summary">
          <h3>Summary</h3>
          <p>{run.report.summary}</p>
          {run.report.recommendations.length ? (
            <>
              <h4>Recommendations</h4>
              <ol>{run.report.recommendations.slice(0, 5).map((r, i) => <li key={i}>{r}</li>)}</ol>
            </>
          ) : null}
          <p className="report-note">From the AI analysis of {formatDate(run.createdAt)} ({run.modelId}).</p>
        </section>
      ) : null}

      <section className="report-section" aria-label="Scanner scorecard">
        <h3>Scanner scorecard</h3>
        <table className="mini-table report-table">
          <thead>
            <tr><th>Scanner</th><th>Findings</th><th>Rating</th><th>With reply</th><th>False positives</th><th>Time lost</th><th>Median first reply</th></tr>
          </thead>
          <tbody>
            {tools.map((t) => {
              const c = costOf.get(t.tool);
              const rating = insight.get(t.tool)?.effectiveness;
              return (
                <tr key={t.tool}>
                  <td>{toolLabel(t.tool)}</td>
                  <td className="num">{t.threads}</td>
                  <td>{rating ? <span className={`pill eff-${rating}`}>{EFFECT_LABEL.get(rating) ?? rating}</span> : <span className="muted">—</span>}</td>
                  <td className="num">{t.withReplyPct}%</td>
                  <td className="num">{pct(t.falsePositiveRate)}</td>
                  <td className="num">{c && c.falsePositives ? `${c.hours} h · ${formatCost(c.cost, cost.settings.currency)}` : '—'}</td>
                  <td className="num">{formatDuration(t.medianFirstReplyMs)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="report-note">
          Time lost is an estimate: false positives × {cost.settings.minutesPerFalsePositive} min × {formatCost(cost.settings.hourlyRate, cost.settings.currency)}/h, the assumptions set in Admin.
          {run?.report ? ' Ratings come from the AI analysis.' : ' Generate an AI analysis to add a rating per scanner.'}
        </p>
      </section>

      <div className="report-columns">
        <section className="report-section" aria-label="Where the risk is">
          <h3>Repositories with the most open critical findings</h3>
          {riskRepos.length === 0 ? (
            <p className="panel-note">No open critical findings.</p>
          ) : (
            <table className="mini-table">
              <tbody>
                {riskRepos.map((b) => (
                  <tr key={b.key}><td>{b.key}</td><td className="num"><a href={listHref(b.drillDown)}>{b.count}</a></td></tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        <section className="report-section" aria-label="Oldest open findings">
          <h3>Oldest open critical and high findings</h3>
          {oldest.length === 0 ? (
            <p className="panel-note">None open.</p>
          ) : (
            <table className="mini-table">
              <tbody>
                {oldest.map((r) => (
                  <tr key={r.thread.id}>
                    <td><a href={threadHref(r.thread.id, range)}>{r.thread.repo} #{r.thread.prNumber}</a></td>
                    <td><span className={`sev sev-${r.thread.severity}`}>{SEVERITY_LABEL[r.thread.severity]}</span></td>
                    <td>{typeLabel(r.thread.findingType)}</td>
                    <td className="num">{formatDate(r.thread.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>

      <section className="report-section report-trend" aria-label="Trend">
        <TrendChart title="Findings per week" buckets={agg.trend.slice(-12)} />
      </section>

      <footer className="report-foot">
        Numbers come from the scanner comments and developer replies FindingTrail read from GitHub. Known credentials are masked.
      </footer>
    </article>
  );
}

/** Prints in the light theme (paper is white) and puts the reader's theme back afterwards, also for Cmd+P. */
function usePrintInLightTheme() {
  useEffect(() => {
    const root = document.documentElement;
    let saved: string | undefined;
    const before = () => {
      saved = root.dataset.theme;
      root.dataset.theme = 'light';
    };
    const after = () => {
      if (saved === undefined) delete root.dataset.theme;
      else root.dataset.theme = saved;
      saved = undefined;
    };
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);
}
function Kpi({ label, value, detail, href }: { label: string; value: string; detail?: string; href: string }) {
  return (
    <a className="report-kpi" href={href}>
      <span className="report-kpi-label">{label}</span>
      <span className="report-kpi-value">{value}</span>
      {detail ? <span className="muted">{detail}</span> : null}
    </a>
  );
}
