import { useState } from 'react';
import { buildDevTracking, sortDevTracking, type DevTrackingRow, type DevTrackingSortKey, type InsightsRun, type ThreadFilters } from '@findingtrail/domain';
import { useDataSource } from '../data/DataProvider';
import { formatDuration } from './Dashboard';
import { SEVERITIES, SEVERITY_LABEL } from './labels';
import { developersHref, listHref, navigate } from './router';
import { EmptyState, ErrorState, Loading } from './states';
import { useAsync } from './useAsync';
interface DevData {
  repos: string[];
  rows: DevTrackingRow[];
  summaries: Map<string, string>;
}
const COLUMNS: { key: DevTrackingSortKey; label: string }[] = [
  { key: 'login', label: 'Engineer' },
  { key: 'openTotal', label: 'Open findings' },
  { key: 'oldestOpenAgeMs', label: 'Oldest open' },
  { key: 'medianFirstReplyMs', label: 'Median first reply' },
  { key: 'medianResolutionMs', label: 'Median resolution' },
  { key: 'handledPct', label: 'Handled' },
];
/** Developer summaries from the newest insights report that has any, matched by login. */
function summariesFrom(runs: InsightsRun[]): Map<string, string> {
  const run = runs.find((r) => r.kind === 'insights' && r.report && r.report.developers.length > 0);
  return new Map((run?.report?.developers ?? []).map((d) => [d.login, d.summary]));
}
export function Developers({ filters }: { filters: ThreadFilters }) {
  const source = useDataSource();
  const [sort, setSort] = useState<{ key: DevTrackingSortKey; dir: 'asc' | 'desc' }>({ key: 'openTotal', dir: 'desc' });
  const range: ThreadFilters = { repo: filters.repo, from: filters.from, to: filters.to };
  const { state, retry } = useAsync<DevData>(async () => {
    const [rows, runs] = await Promise.all([source.listAllThreadRows(), source.listInsightsRuns()]);
    return {
      repos: [...new Set(rows.map((r) => r.thread.repo))].sort(),
      rows: buildDevTracking(rows, range),
      summaries: summariesFrom(runs),
    };
  }, JSON.stringify(range));
  const set = (patch: Partial<ThreadFilters>) => {
    const next = { ...range, ...patch };
    for (const k of Object.keys(next) as (keyof typeof next)[]) if (!next[k]) delete next[k];
    navigate(developersHref(next), true);
  };
  const toggleSort = (key: DevTrackingSortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'login' ? 'asc' : 'desc' }));
  return (
    <section aria-labelledby="developers-title" className="developers">
      <h2 id="developers-title">Developers</h2>
      <div className="filters-card">
        <form className="filters" aria-label="Developers filters" onSubmit={(e) => e.preventDefault()}>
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
      {state.status === 'loading' ? <Loading label="Loading developers…" rows={6} /> : null}
      {state.status === 'error' ? <ErrorState message="Could not load developers." retry={retry} /> : null}
      {state.status === 'ready' ? (
        state.data.rows.length === 0 ? (
          <EmptyState message="No engineers found for the selected scope." />
        ) : (
          <DevTable data={state.data} sort={sort} onSort={toggleSort} />
        )
      ) : null}
    </section>
  );
}
function DevTable({ data, sort, onSort }: { data: DevData; sort: { key: DevTrackingSortKey; dir: 'asc' | 'desc' }; onSort: (k: DevTrackingSortKey) => void }) {
  const rows = sortDevTracking(data.rows, sort.key, sort.dir);
  return (
    <div className="table-wrap">
      <table className="threads dev-table" aria-label="Engineers">
        <thead>
          <tr>
            {COLUMNS.map((c) => (
              <th key={c.key} aria-sort={sort.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                <button type="button" className="sort-button" onClick={() => onSort(c.key)}>
                  {c.label}
                  <span aria-hidden="true">{sort.key === c.key ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}</span>
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((d) => (
            <tr key={d.login}>
              <td data-label="Engineer">
                <a href={listHref(d.drillDown.all)}>{d.login}</a>
                {data.summaries.get(d.login) ? <p className="muted dev-summary">{data.summaries.get(d.login)}</p> : null}
              </td>
              <td data-label="Open findings">
                <a className="num" href={listHref(d.drillDown.open)} aria-label={`${d.login}: ${d.openTotal} open findings`}>{d.openTotal}</a>{' '}
                {SEVERITIES.filter((s) => d.openBySeverity[s]).map((s) => (
                  <a key={s} className={`sev sev-${s}`} href={listHref(d.drillDown.openBySeverity[s])} aria-label={`${d.login}: ${d.openBySeverity[s]} ${SEVERITY_LABEL[s]} open`}>
                    {d.openBySeverity[s]} {SEVERITY_LABEL[s]}
                  </a>
                ))}
              </td>
              <td data-label="Oldest open" className="num">
                {d.oldestOpenAgeMs === null ? '—' : <a href={listHref(d.drillDown.open)}>{formatDuration(d.oldestOpenAgeMs)}</a>}
              </td>
              <td data-label="Median first reply" className="num">
                {d.medianFirstReplyMs === null ? '—' : <a href={listHref(d.drillDown.firstReply)}>{formatDuration(d.medianFirstReplyMs)}</a>}
              </td>
              <td data-label="Median resolution" className="num">
                {d.medianResolutionMs === null ? '—' : <a href={listHref(d.drillDown.resolution)}>{formatDuration(d.medianResolutionMs)}</a>}
              </td>
              <td data-label="Handled" className="num">
                <a href={listHref(d.drillDown.handled)}>{d.handledPct}%</a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
