import { useMemo, useState } from 'react';
import { repoHost, type ThreadFilters } from '@findingtrail/domain';
import type { Role } from '../auth/authClient';
import { useDataSource } from '../data/DataProvider';
import { ExportButton } from './ExportButton';
import { FilterBar, type FilterOptions } from './FilterBar';
import { adminHref, listHref, navigate } from './router';
import { KpiStrip } from './KpiStrip';
import { CardsIcon, TableIcon } from './icons';
import { ThreadList, type ViewMode } from './ThreadList';
import { useAsync } from './useAsync';
const PAGE_SIZE = 25;
const VIEW_KEY = 'findingtrail.explorer.view';
function loadView(): ViewMode {
  try {
    return window.localStorage.getItem(VIEW_KEY) === 'table' ? 'table' : 'cards';
  } catch {
    return 'cards';
  }
}
const uniq = (xs: string[]) => [...new Set(xs)].sort();
export function Explorer({ filters, role }: { filters: ThreadFilters; role?: Role }) {
  const source = useDataSource();
  const key = JSON.stringify(filters);
  const [view, setViewState] = useState<ViewMode>(loadView);
  const setView = (v: ViewMode) => {
    setViewState(v);
    try {
      window.localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* storage unavailable: the choice just is not remembered */
    }
  };
  const change = (f: ThreadFilters) => navigate(listHref(f), true);
  const patch = (p: Partial<ThreadFilters>) => {
    const next = { ...filters, ...p };
    for (const k of Object.keys(next) as (keyof ThreadFilters)[]) if (next[k] === undefined) delete next[k];
    change(next);
  };
  const [pageState, setPageState] = useState({ key, page: 0 });
  const page = pageState.key === key ? pageState.page : 0;
  const options = useAsync(async () => {
    const rows = await source.listAllThreadRows();
    return {
      repos: uniq(rows.map((r) => r.thread.repo)),
      tools: uniq(rows.map((r) => r.thread.tool)),
      types: uniq(rows.map((r) => r.thread.findingType)),
      prAuthors: uniq(rows.flatMap((r) => (r.pr ? [r.pr.author] : []))),
      devs: uniq(rows.flatMap((r) => r.comments.filter((c) => c.role === 'dev').map((c) => c.author))),
    } satisfies FilterOptions;
  }, 'options');
  // Known only once every thread has been listed; until then the generic empty message applies.
  const noGitlabData = options.state.status === 'ready' && !options.state.data.repos.some((r) => repoHost(r) === 'gitlab');
  const list = useAsync(() => source.listThreadRows(filters, { page, pageSize: PAGE_SIZE }), `${key}|${page}`);
  const empty: FilterOptions = { repos: [], tools: [], types: [], prAuthors: [], devs: [] };
  const opts = useMemo(() => (options.state.status === 'ready' ? options.state.data : empty), [options.state]);
  return (
    <section aria-labelledby="explorer-title">
      <div className="page-head">
        <h2 id="explorer-title">Thread explorer</h2>
        <div className="page-tools">
          <div className="view-toggle" role="group" aria-label="View">
            <button type="button" aria-pressed={view === 'cards'} onClick={() => setView('cards')}><CardsIcon /> Cards</button>
            <button type="button" aria-pressed={view === 'table'} onClick={() => setView('table')}><TableIcon /> Table</button>
          </div>
          <ExportButton filters={filters} />
        </div>
      </div>
      <KpiStrip filters={filters} onChange={patch} />
      <FilterBar filters={filters} options={opts} onChange={change} />
      <ThreadList
        state={list.state}
        retry={list.retry}
        onClear={() => navigate(listHref({}), true)}
        noGitlabData={noGitlabData}
        onOpenAdmin={role === 'admin' ? () => navigate(adminHref()) : undefined}
        filters={filters}
        view={view}
        onPage={(p) => setPageState({ key, page: p })}
      />
    </section>
  );
}
