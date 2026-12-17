import { useEffect, useState, type KeyboardEvent } from 'react';
import {
  aggregateSnapshots,
  type Aggregate,
  type BacklogList,
  type Bucket,
  type MergedOpenList,
  buildBacklog,
  buildMergedWithOpenFinding,
  dailyTrend,
  replyOutcomes,
  topDevs,
  topRepos,
  type ThreadFilters,
  OVERVIEW_SPEC,
} from '@findingtrail/domain';
import { openInEditMode, readStartPage } from './dashboards/startPage';
import { useDataSource } from '../data/DataProvider';
import { BarList, DonutChart, Sparkline, TrendChart } from './charts';
import { formatDuration } from './format';
import { CLASSIFICATION_LABEL, formatDate, SEVERITIES, SEVERITY_LABEL, toolLabel, typeLabel } from './labels';
import type { Role } from '../auth/authClient';
import { Boards } from './dashboards/Boards';
import { boardHref, listHref, metricsHref, navigate, threadHref, type Board } from './router';
import { EmptyState, ErrorState, Loading } from './states';
import { useAsync } from './useAsync';
export { formatDuration };
interface DashboardData {
  agg: Aggregate;
  repos: string[];
  backlog: BacklogList;
  merged: MergedOpenList;
  devs: Bucket[];
  repoTop: Bucket[];
  outcomes: Bucket[];
  daily: Bucket[];
  /** True when no From date is set, so the daily chart shows its default window. */
  dailyDefault: boolean;
}
const TABS: { board: Board; label: string }[] = [
  { board: 'overview', label: 'Overview' },
  { board: 'mine', label: 'My dashboards' },
  { board: 'shared', label: 'Shared' },
];
export function Dashboard({ filters, board = 'overview', dash, role, plain = false }: { filters: ThreadFilters; board?: Board; dash?: string; role?: Role; plain?: boolean }) {
  const source = useDataSource();
  const tabs = source.dashboards !== undefined;
  // The Metrics nav link opens the user's start dashboard, when one is chosen; the Overview tab always shows Overview.
  const start = tabs && plain ? readStartPage() : null;
  useEffect(() => {
    if (start) navigate(boardHref(start.scope, start.id), true);
  }, [start?.scope, start?.id]);
  const active: Board = tabs ? board : 'overview';
  const onKeyDown = (e: KeyboardEvent, index: number) => {
    const last = TABS.length - 1;
    const next = e.key === 'ArrowRight' ? (index === last ? 0 : index + 1) : e.key === 'ArrowLeft' ? (index === 0 ? last : index - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? last : -1;
    if (next < 0) return;
    e.preventDefault();
    navigate(boardHref(TABS[next].board), true);
    document.getElementById(`board-tab-${TABS[next].board}`)?.focus();
  };
  return (
    <section aria-labelledby="metrics-title">
      <h2 id="metrics-title">Metrics</h2>
      {tabs ? (
        <div className="board-tabs" role="tablist" aria-label="Dashboards">
          {TABS.map((t, i) => (
            <button
              key={t.board}
              type="button"
              role="tab"
              id={`board-tab-${t.board}`}
              aria-selected={active === t.board}
              aria-controls="board-panel"
              tabIndex={active === t.board ? 0 : -1}
              onClick={() => navigate(boardHref(t.board), true)}
              onKeyDown={(e) => onKeyDown(e, i)}
            >
              {t.label}
            </button>
          ))}
        </div>
      ) : null}
      <div id="board-panel" role={tabs ? 'tabpanel' : undefined} aria-labelledby={tabs ? `board-tab-${active}` : undefined}>
        {start ? null : active === 'overview' ? <Overview filters={filters} customizable={tabs} /> : <Boards key={active} scope={active} dash={dash} role={role} />}
      </div>
    </section>
  );
}
/** One colour per reply label: green fixed, amber false positive, violet risk accepted, blue question, grey other. */
const REPLY_COLORS: Record<string, string> = {
  fixed: '#16a34a',
  false_positive: '#f59e0b',
  risk_accepted: '#7c5cff',
  question: '#2563eb',
  other: '#94a3b8',
};
function Overview({ filters, customizable }: { filters: ThreadFilters; customizable: boolean }) {
  const source = useDataSource();
  const [copyError, setCopyError] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  const customize = async () => {
    const api = source.dashboards;
    if (!api) return;
    setCopying(true);
    setCopyError(null);
    try {
      const d = await api.create({ title: 'My overview', spec: OVERVIEW_SPEC });
      openInEditMode(d.id);
      navigate(boardHref('mine', d.id));
    } catch (e) {
      setCopyError(e instanceof Error && e.message ? e.message : 'Could not create the dashboard. Try again.');
      setCopying(false);
    }
  };
  const range = { repo: filters.repo, from: filters.from, to: filters.to };
  const { state, retry } = useAsync(async () => {
    const [snapshots, rows] = await Promise.all([source.getSnapshots({ repo: range.repo }), source.listAllThreadRows()]);
    const agg = aggregateSnapshots(snapshots, range);
    return {
      agg,
      repos: [...new Set(rows.map((r) => r.thread.repo))].sort(),
      backlog: buildBacklog(rows, agg.filters),
      merged: buildMergedWithOpenFinding(rows, agg.filters),
      devs: topDevs(rows, agg.filters),
      repoTop: topRepos(rows, { ...agg.filters, repo: undefined }),
      outcomes: replyOutcomes(rows, agg.filters),
      daily: dailyTrend(rows, range),
      dailyDefault: !range.from,
    };
  }, JSON.stringify(range));
  const set = (patch: Partial<ThreadFilters>) => {
    const next = { ...range, ...patch };
    for (const k of Object.keys(next) as (keyof typeof next)[]) if (!next[k]) delete next[k];
    navigate(metricsHref(next), true);
  };
  return (
    <>
      {customizable ? (
        <div className="overview-customize">
          <p className="panel-note">This overview is the same for everyone. Make your own copy to add, remove, resize and filter widgets.</p>
          <button type="button" className="btn-primary" onClick={() => void customize()} disabled={copying}>{copying ? 'Creating…' : 'Customize'}</button>
          {copyError ? <p role="alert" className="status-error">{copyError}</p> : null}
        </div>
      ) : null}
      <div className="filters-card">
      <form className="filters" aria-label="Metrics filters" onSubmit={(e) => e.preventDefault()}>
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
      {state.status === 'loading' ? <Loading label="Loading metrics…" cards={5} rows={0} /> : null}
      {state.status === 'error' ? <ErrorState message="Could not load metrics." retry={retry} /> : null}
      {state.status === 'ready' ? <Body data={state.data} /> : null}
    </>
  );
}
function Body({ data }: { data: DashboardData }) {
  const { agg, backlog, merged, devs, repoTop, outcomes, daily, dailyDefault } = data;
  if (agg.total.count === 0) return <EmptyState message="No data for the selected range." />;
  return (
    <>
      <div className="cards">
        <MetricCard label="Threads" value={String(agg.total.count)} href={listHref(agg.total.drillDown)} spark={agg.trend.map((b) => b.count)} delta={recentChange(agg.trend)} />
        <MetricCard label="With dev reply" value={`${agg.withReply.pct}%`} detail={`${agg.withReply.count} threads`} href={listHref(agg.withReply.drillDown)} />
        <MetricCard label="Resolved" value={`${agg.resolved.pct}%`} detail={`${agg.resolved.count} threads`} href={listHref(agg.resolved.drillDown)} />
        <MetricCard label="Median time to first reply" value={formatDuration(agg.medianReply.medianMs)} detail={`${agg.medianReply.count} threads`} href={listHref(agg.medianReply.drillDown)} />
        <MetricCard label="Median time to resolution" value={formatDuration(agg.medianResolution.medianMs)} detail={`${agg.medianResolution.count} threads`} href={listHref(agg.medianResolution.drillDown)} />
      </div>
      <div className="panels">
        <BarList title="By tool" buckets={agg.byTool} label={toolLabel} />
        <BarList title="By finding type" buckets={agg.byType} label={typeLabel} />
        <BarList
          title="By severity"
          buckets={bySeverityRank(agg.bySeverity)}
          label={(k) => SEVERITY_LABEL[k as keyof typeof SEVERITY_LABEL] ?? k}
          color={(k) => `var(--sev-${k in SEVERITY_LABEL ? k : 'unknown'})`}
        />
        <BarList title="By repository" buckets={agg.byRepo} limit={8} />
        {outcomes.length > 0 ? (
          <DonutChart
            title="What developers answered"
            buckets={outcomes}
            wide
            showShare
            centerLabel="replies"
            label={(k) => CLASSIFICATION_LABEL[k as keyof typeof CLASSIFICATION_LABEL] ?? k}
            color={(k) => REPLY_COLORS[k]}
          />
        ) : null}
        <TrendChart title="Daily trend" buckets={daily} note={dailyDefault ? `Last ${daily.length} days. Set From and To above to see another range.` : undefined} />
        <BarList title="Top devs (threads they replied in)" buckets={devs} />
        <BarList title="Top repositories (open threads)" buckets={repoTop} />
        <section className="panel" aria-label="Backlog without reply">
          <h3>
            Backlog without reply: <a href={listHref(backlog.drillDown)}>{backlog.count} threads</a>
          </h3>
          {backlog.items.length === 0 ? (
            <p className="panel-note">No pending threads.</p>
          ) : (
            <table className="mini-table">
              <thead>
                <tr><th>Pull request</th><th>Severity</th><th>Created</th></tr>
              </thead>
              <tbody>
                {backlog.items.map((r) => (
                  <tr key={r.thread.id}>
                    <td>
                      <a href={threadHref(r.thread.id, backlog.drillDown)}>
                        {r.thread.repo} PR #{r.thread.prNumber}
                      </a>
                    </td>
                    <td><span className={`sev sev-${r.thread.severity}`}>{SEVERITY_LABEL[r.thread.severity]}</span></td>
                    <td className="num">{formatDate(r.thread.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        <section className="panel" aria-label="Merged PRs with open finding">
          <h3>
            Merged PRs with open finding: <a href={listHref(merged.drillDown)}>{merged.count} threads</a>
          </h3>
          {merged.prs.length === 0 ? (
            <p className="panel-note">None.</p>
          ) : (
            <table className="mini-table">
              <thead>
                <tr><th>Pull request</th><th>Open threads</th></tr>
              </thead>
              <tbody>
                {merged.prs.map((p) => (
                  <tr key={`${p.repo}#${p.number}`}>
                    <td>
                      <a href={listHref(p.drillDown)}>
                        {p.repo} #{p.number}
                      </a>
                    </td>
                    <td className="num">{p.openThreads} open</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </>
  );
}
/** Severity buckets in severity order (critical first), not by count. */
export const bySeverityRank = (buckets: Bucket[]) =>
  [...buckets].sort((a, b) => rank(a.key) - rank(b.key));
const rank = (k: string) => {
  const i = SEVERITIES.indexOf(k as (typeof SEVERITIES)[number]);
  return i < 0 ? SEVERITIES.length : i;
};
/** Threads in the last 4 weeks against the 4 weeks before; null without enough history. */
/** Threads in the 4 weeks up to the latest active week against the 4 weeks before (calendar weeks, gaps count as 0). */
export function recentChange(trend: Bucket[]): { pct: number; weeks: number } | null {
  const WEEK = 7 * 86_400_000;
  const dated = trend.map((b) => ({ at: Date.parse(b.drillDown.from ?? ''), n: b.count })).filter((b) => Number.isFinite(b.at));
  if (dated.length < 2) return null;
  const latest = Math.max(...dated.map((b) => b.at));
  const inRange = (lo: number, hi: number) => dated.filter((b) => b.at > latest - hi * WEEK && b.at <= latest - lo * WEEK).reduce((s, b) => s + b.n, 0);
  const last = inRange(0, 4);
  const prev = inRange(4, 8);
  if (prev === 0) return null;
  return { pct: Math.round(((last - prev) / prev) * 100), weeks: 4 };
}
function MetricCard({ label, value, detail, href, spark, delta }: { label: string; value: string; detail?: string; href: string; spark?: number[]; delta?: { pct: number; weeks: number } | null }) {
  // More findings is not good news: an increase is shown in the warning color.
  const deltaText = delta ? `${delta.pct > 0 ? '▲' : delta.pct < 0 ? '▼' : '■'} ${Math.abs(delta.pct)}% vs prior ${delta.weeks} weeks` : null;
  return (
    <div className="card">
      <a href={href} aria-label={`${label}: ${value}${detail ? ` (${detail})` : ''}${deltaText ? `, ${deltaText.slice(2)}` : ''}`}>
        <span>{label}</span>
        <span className="value">{value}</span>
        {detail ? <span className="muted">{detail}</span> : null}
        {deltaText ? <span className={`card-delta ${delta!.pct > 0 ? 'card-delta-up' : 'card-delta-down'}`}>{deltaText}</span> : null}
        {spark ? <Sparkline values={spark} /> : null}
      </a>
    </div>
  );
}
