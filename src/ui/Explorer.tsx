import { useMemo, useState } from 'react';
import type { ThreadFilters } from '@aikido-insights/domain';
import { useDataSource } from '../data/DataProvider';
import { ExportButton } from './ExportButton';
import { FilterBar, type FilterOptions } from './FilterBar';
import { listHref, navigate } from './router';
import { ThreadList } from './ThreadList';
import { useAsync } from './useAsync';
const PAGE_SIZE = 25;
const uniq = (xs: string[]) => [...new Set(xs)].sort();
export function Explorer({ filters }: { filters: ThreadFilters }) {
  const source = useDataSource();
  const key = JSON.stringify(filters);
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
  const list = useAsync(() => source.listThreadRows(filters, { page, pageSize: PAGE_SIZE }), `${key}|${page}`);
  const empty: FilterOptions = { repos: [], tools: [], types: [], prAuthors: [], devs: [] };
  const opts = useMemo(() => (options.state.status === 'ready' ? options.state.data : empty), [options.state]);
  return (
    <section aria-labelledby="explorer-title">
      <div className="page-head">
        <h2 id="explorer-title">Thread explorer</h2>
        <ExportButton filters={filters} />
      </div>
      <FilterBar filters={filters} options={opts} onChange={(f) => navigate(listHref(f), true)} />
      <ThreadList
        state={list.state}
        retry={list.retry}
        onClear={() => navigate(listHref({}), true)}
        filters={filters}
        onPage={(p) => setPageState({ key, page: p })}
      />
    </section>
  );
}
