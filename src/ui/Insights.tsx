import { useState } from 'react';
import { buildToolAggregates, DEFAULT_COST, DEMO_MODEL_ID, EFFECTIVENESS_GUIDE, falsePositiveCost, formatCost, type CostSummary, type InsightsReport, type InsightsRun, type ThreadFilters, type ToolAggregate, type ToolInsight } from '@findingtrail/domain';
import type { Role } from '../auth/authClient';
import { useDataSource } from '../data/DataProvider';
import type { AdminApi, InsightsScope } from '../data/types';
import { formatDuration } from './Dashboard';
import { formatDateTime, toolLabel } from './labels';
import { insightsHref, listHref, navigate, reportHref } from './router';
import { EmptyState, ErrorState, Loading } from './states';
import { SeverityBar } from './SeverityBar';
import { ToolBadge } from './ToolBadge';
import { useAsync } from './useAsync';
import { guardrailSummary, runErrorLabel } from './guardrailLabels';
const SAMPLE_LABEL = 'Sample data (no model called)';
const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');
const pct = (v: number | null) => (v === null ? '—' : `${Math.round(v * 1000) / 10}%`);
const scopeOf = (f: ThreadFilters): InsightsScope => ({
  ...(f.repo ? { repo: f.repo } : {}),
  ...(f.from ? { from: f.from } : {}),
  ...(f.to ? { to: f.to } : {}),
});
const sameScope = (a: InsightsScope, b: InsightsScope) => a.repo === b.repo && a.from === b.from && a.to === b.to;
const scopeText = (s: InsightsScope) =>
  [s.repo ?? 'All repositories', s.from ? `from ${s.from}` : null, s.to ? `to ${s.to}` : null].filter(Boolean).join(', ');
/** Newest successful insights run with a report; prefers one made for the selected scope. */
function pickRun(runs: InsightsRun[], scope: InsightsScope): InsightsRun | null {
  const ok = runs.filter((r) => r.kind === 'insights' && (r.status === 'succeeded' || r.status === 'partial') && r.report);
  return ok.find((r) => sameScope(r.filters, scope)) ?? ok[0] ?? null;
}
/** Ratings built on few repositories are examples, not a verdict on a product. */
export const FEW_REPOS = 5;
export function repoCountsByTool(rows: { thread: { tool: string; repo: string } }[], range: ThreadFilters): Record<string, number> {
  const seen = new Map<string, Set<string>>();
  for (const { thread } of rows) {
    if (range.repo && thread.repo !== range.repo) continue;
    const set = seen.get(thread.tool) ?? new Set<string>();
    set.add(thread.repo);
    seen.set(thread.tool, set);
  }
  return Object.fromEntries([...seen].map(([tool, set]) => [tool, set.size]));
}
interface InsightsData {
  repos: string[];
  aggregates: ToolAggregate[];
  /** Distinct repositories with at least one thread of each tool, within the selected repository. */
  repoCounts: Record<string, number>;
  runs: InsightsRun[];
  cost: CostSummary;
}
export function Insights({ filters, role }: { filters: ThreadFilters; role?: Role }) {
  const source = useDataSource();
  const [version, setVersion] = useState(0);
  const range: ThreadFilters = { repo: filters.repo, from: filters.from, to: filters.to };
  const { state, retry } = useAsync<InsightsData>(async () => {
    const [rows, runs, config] = await Promise.all([
      source.listAllThreadRows(),
      source.listInsightsRuns(),
      source.getAppConfig().catch(() => ({ demoMode: false, cost: DEFAULT_COST })),
    ]);
    return {
      repos: [...new Set(rows.map((r) => r.thread.repo))].sort(),
      aggregates: buildToolAggregates(rows, range),
      repoCounts: repoCountsByTool(rows, range),
      runs,
      cost: falsePositiveCost(rows, config.cost ?? DEFAULT_COST, range),
    };
  }, `${JSON.stringify(range)}:${version}`);
  const set = (patch: Partial<ThreadFilters>) => {
    const next = { ...range, ...patch };
    for (const k of Object.keys(next) as (keyof typeof next)[]) if (!next[k]) delete next[k];
    navigate(insightsHref(next), true);
  };
  const admin = role === 'admin' ? source.admin : undefined;
  return (
    <section aria-labelledby="insights-title" className="insights">
      <h2 id="insights-title">Insights</h2>
      <div className="filters-card">
        <form className="filters" aria-label="Insights filters" onSubmit={(e) => e.preventDefault()}>
          <label>
            Repository
            <select value={filters.repo ?? ''} onChange={(e) => set({ repo: e.target.value || undefined })}>
              <option value="">All</option>
              {(state.status === 'ready' ? state.data.repos : filters.repo ? [filters.repo] : []).map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </label>
          <label>
            From
            <input type="date" value={filters.from ?? ''} onChange={(e) => set({ from: e.target.value || undefined })} />
          </label>
          <label>
            To
            <input type="date" value={filters.to ?? ''} onChange={(e) => set({ to: e.target.value || undefined })} />
          </label>
        </form>
      </div>
      <p className="insights-report-link">
        <a className="btn-link" href={reportHref(range)}>Executive report (PDF) →</a>
      </p>
      {admin ? <RunActions admin={admin} scope={scopeOf(filters)} onDone={() => setVersion((v) => v + 1)} /> : null}
      {state.status === 'loading' ? <Loading label="Loading insights…" rows={5} /> : null}
      {state.status === 'error' ? <ErrorState message="Could not load insights." retry={retry} /> : null}
      {state.status === 'ready' ? <Body data={state.data} range={range} /> : null}
    </section>
  );
}
function RunActions({ admin, scope, onDone }: { admin: AdminApi; scope: InsightsScope; onDone: () => void }) {
  const [busy, setBusy] = useState<'insights' | 'classify' | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  async function run(kind: 'insights' | 'classify') {
    setBusy(kind);
    setNotice(null);
    try {
      if (kind === 'insights') {
        const r = await admin.generateInsights(scope);
        setNotice({ ok: true, text: r.status === 'partial' ? 'Analysis finished with partial results.' : 'Analysis finished.' });
      } else {
        const r = await admin.classifyReplies();
        setNotice({
          ok: true,
          text: r.status === 'partial' ? `Classified ${r.classified} threads, ${r.remaining} left. Run it again to continue.` : `Classified ${r.classified} threads.`,
        });
      }
      onDone();
    } catch (e) {
      setNotice({ ok: false, text: message(e) });
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="panel insights-actions" aria-label="Analysis actions">
      <button type="button" className="btn-primary" disabled={busy !== null} onClick={() => void run('insights')}>
        {busy === 'insights' ? 'Generating analysis…' : 'Generate analysis'}
      </button>
      <button type="button" disabled={busy !== null} onClick={() => void run('classify')}>
        {busy === 'classify' ? 'Classifying replies…' : 'Classify replies'}
      </button>
      <span className="panel-note">The analysis uses the filters above: {scopeText(scope)}.</span>
      {busy ? <p role="status">This can take a minute. Keep this page open.</p> : null}
      {notice ? <p role={notice.ok ? 'status' : 'alert'} className={notice.ok ? 'status-ok' : 'status-error'}>{notice.text}</p> : null}
    </div>
  );
}
function Body({ data, range }: { data: InsightsData; range: ThreadFilters }) {
  const scope = scopeOf(range);
  const run = pickRun(data.runs, scope);
  return (
    <>
      <CostPanel cost={data.cost} />
      <ToolTable aggregates={data.aggregates} range={range} cost={data.cost} />
      <ReportPanel run={run} scope={scope} repoCounts={data.repoCounts} />
      <RunHistory runs={data.runs} />
    </>
  );
}
/** Estimated developer time and money spent on findings developers called false positives. */
function CostPanel({ cost }: { cost: CostSummary }) {
  const { settings, total, tools } = cost;
  const worst = tools.find((t) => t.falsePositives > 0);
  return (
    <section className="panel cost-panel" aria-label="Cost of false positives">
      <div className="cost-panel-head">
        <h3>Cost of false positives</h3>
        <span className="muted">Estimate: {settings.minutesPerFalsePositive} min per false positive at {formatCost(settings.hourlyRate, settings.currency)}/h, set in Admin</span>
      </div>
      <div className="cost-panel-body">
        <p className="cost-total">
          <span className="cost-hours">{total.hours} h</span>
          <span className="cost-money">{formatCost(total.cost, settings.currency)}</span>
        </p>
        <p>
          {total.falsePositives === 0
            ? 'No reply has been classified as a false positive in this scope.'
            : `Developers called ${total.falsePositives} findings false positives.${worst ? ` ${toolLabel(worst.tool)} accounts for ${Math.round((worst.falsePositives / total.falsePositives) * 100)}% of that time.` : ''}`}
        </p>
      </div>
    </section>
  );
}
function ToolTable({ aggregates, range, cost }: { aggregates: ToolAggregate[]; range: ThreadFilters; cost: CostSummary }) {
  const costOf = new Map(cost.tools.map((t) => [t.tool, t]));
  if (aggregates.length === 0) return <EmptyState message="No findings for the selected scope." />;
  const link = (tool: string, extra: ThreadFilters = {}) => listHref({ ...range, tool, findingsOnly: true, ...extra });
  return (
    <section className="panel" aria-label="Tools">
      <h3>Tools</h3>
      <div className="table-wrap">
        <table className="threads insights-table" aria-label="Tool comparison">
          <thead>
            <tr>
              <th>Tool</th><th>Threads</th><th>Severity mix</th><th>With reply</th><th>Median first reply</th><th>Median resolution</th>
              <th>Resolved <span className="th-sub">bot · person</span></th><th>Merged with open</th><th>False positives</th><th>Time lost</th>
            </tr>
          </thead>
          <tbody>
            {aggregates.map((a) => (
              <tr key={a.tool}>
                <td data-label="Tool"><ToolBadge tool={a.tool} /></td>
                <td data-label="Threads" className="num"><a href={link(a.tool)}>{a.threads}</a></td>
                <td data-label="Severity mix"><SeverityBar counts={a.bySeverity} /></td>
                <td data-label="With reply" className="num"><a href={link(a.tool, { hasDevReply: true })}>{a.withReplyPct}%</a></td>
                <td data-label="Median first reply" className="num">{formatDuration(a.medianFirstReplyMs)}</td>
                <td data-label="Median resolution" className="num">{formatDuration(a.medianResolutionMs)}</td>
                <td data-label="Resolved (bot · person)" className="num" aria-label={`${a.resolvedByBot} by bot, ${a.resolvedByPerson} by a person`}>
                  {a.resolvedByBot} · {a.resolvedByPerson}
                </td>
                <td data-label="Merged with open" className="num">
                  <a href={link(a.tool, { resolved: false, prState: 'merged' })}>{a.mergedWithOpenFinding}</a>
                </td>
                <td data-label="False positives" className="num">
                  {a.falsePositiveRate === null ? '—' : <a href={link(a.tool, { classification: 'false_positive' })}>{pct(a.falsePositiveRate)}</a>}
                </td>
                <td data-label="Time lost" className="num">
                  {costOf.get(a.tool)?.falsePositives ? (
                    <span className="time-lost">
                      <span>{costOf.get(a.tool)!.hours} h</span>
                      <span className="muted">{formatCost(costOf.get(a.tool)!.cost, cost.settings.currency)}</span>
                    </span>
                  ) : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
function List({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <>
      <h5>{title}</h5>
      <ul>{items.map((t, i) => <li key={i}>{t}</li>)}</ul>
    </>
  );
}
const EFFECT_LABEL = new Map(EFFECTIVENESS_GUIDE.map((g) => [g.value as string, g.label]));
const EFFECT_MEANING = new Map(EFFECTIVENESS_GUIDE.map((g) => [g.value as string, g.meaning]));
function ToolCard({ insight, metric, repos }: { insight: ToolInsight; metric?: ToolAggregate; repos?: number }) {
  return (
    <article className="panel insight-card" aria-label={`${toolLabel(insight.tool)} analysis`}>
      <h4><ToolBadge tool={insight.tool} /> <span className={`pill eff-${insight.effectiveness}`} title={EFFECT_MEANING.get(insight.effectiveness)}>{EFFECT_LABEL.get(insight.effectiveness) ?? insight.effectiveness}</span></h4>
      {metric ? <p className="muted">{metric.threads} threads, false positives {pct(metric.falsePositiveRate)}</p> : null}
      {repos !== undefined ? (
        <p className="muted">
          Based on {repos} {repos === 1 ? 'repository' : 'repositories'}.{repos < FEW_REPOS ? ' With so few repositories, read this rating as an example, not as a verdict on the tool.' : ''}
        </p>
      ) : null}
      <p>{insight.noise}</p>
      {insight.autofixAcceptance ? <p><strong>AutoFix:</strong> {insight.autofixAcceptance}</p> : null}
      <List title="False positive signals" items={insight.falsePositiveSignals} />
      <List title="Strengths" items={insight.strengths} />
      <List title="Weaknesses" items={insight.weaknesses} />
      <List title="Recommendations" items={insight.recommendations} />
    </article>
  );
}
function ReportPanel({ run, scope, repoCounts }: { run: InsightsRun | null; scope: InsightsScope; repoCounts: Record<string, number> }) {
  if (!run || !run.report) {
    return (
      <section className="panel" aria-label="AI report">
        <h3>AI report</h3>
        <EmptyState message="No AI analysis yet." hint="An admin can generate one from this page." />
      </section>
    );
  }
  const report: InsightsReport = run.report;
  const sample = run.modelId === DEMO_MODEL_ID;
  const metrics = new Map(report.metrics.map((m) => [m.tool, m]));
  return (
    <section className="panel" aria-label="AI report">
      <h3>AI report</h3>
      <p className="muted">
        {formatDateTime(run.createdAt)} · {sample ? SAMPLE_LABEL : run.modelId} · Scope: {scopeText(run.filters)}
        {!sameScope(run.filters, scope) ? ' (differs from the selected filters)' : ''}
      </p>
      <p className="insight-summary">{report.summary}</p>
      <details className="run-notes">
        <summary>What the ratings mean</summary>
        <ul className="eff-legend" aria-label="Effectiveness ratings">
          {EFFECTIVENESS_GUIDE.map((g) => (
            <li key={g.value}><span className={`pill eff-${g.value}`}>{g.label}</span><span>{g.meaning}</span></li>
          ))}
        </ul>
      </details>
      <div className="cards insight-cards">
        {report.tools.map((t) => <ToolCard key={t.tool} insight={t} metric={metrics.get(t.tool)} repos={repoCounts[t.tool]} />)}
      </div>
      <h4>Comparison</h4>
      {report.comparison.ranking.length > 0 ? (
        <ol>{report.comparison.ranking.map((r) => <li key={r.tool}><strong>{toolLabel(r.tool)}</strong>: {r.rationale}</li>)}</ol>
      ) : null}
      {report.comparison.notes ? <p>{report.comparison.notes}</p> : null}
      <List title="Recommendations" items={report.recommendations} />
    </section>
  );
}
function errorCell(r: InsightsRun): string {
  const summary = guardrailSummary(r.stats);
  const label = r.errorCode ? runErrorLabel(r.errorCode) : '';
  return [label, summary ? `(${summary})` : ''].filter(Boolean).join(' ') || '—';
}
function RunHistory({ runs }: { runs: InsightsRun[] }) {
  if (runs.length === 0) return null;
  return (
    <section className="panel" aria-label="Run history">
      <h3>Run history</h3>
      <div className="table-wrap">
        <table className="threads" aria-label="Analysis runs">
          <thead>
            <tr><th>Date</th><th>Kind</th><th>Model</th><th>Status</th><th>Tokens in</th><th>Tokens out</th><th>Latency</th><th>Error</th></tr>
          </thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.id}>
                <td data-label="Date">{formatDateTime(r.createdAt)}</td>
                <td data-label="Kind">{r.kind}</td>
                <td data-label="Model">{r.modelId === DEMO_MODEL_ID ? SAMPLE_LABEL : r.modelId}</td>
                <td data-label="Status">{r.status}</td>
                <td data-label="Tokens in" className="num">{r.inputTokens ?? '—'}</td>
                <td data-label="Tokens out" className="num">{r.outputTokens ?? '—'}</td>
                <td data-label="Latency" className="num">{r.latencyMs === null ? '—' : `${r.latencyMs} ms`}</td>
                <td data-label="Error">{errorCell(r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
