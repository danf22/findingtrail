import type { Page } from '../data';
import type { ThreadFilters, ThreadRow } from '@aikido-insights/domain';
import { formatDate, PR_STATE_LABEL, relativeTime, SEVERITY_LABEL, typeLabel } from './labels';
import { ToolBadge } from './ToolBadge';
import { ResolutionPill } from './ResolutionPill';
import { threadHref } from './router';
import { EmptyState, ErrorState, Loading } from './states';
import type { AsyncState } from './useAsync';
export function ThreadList({
  state,
  retry,
  filters,
  onPage,
  onClear,
}: {
  state: AsyncState<Page<ThreadRow>>;
  retry: () => void;
  filters: ThreadFilters;
  onPage: (page: number) => void;
  onClear: () => void;
}) {
  if (state.status === 'loading') return <Loading label="Loading threads…" rows={8} />;
  if (state.status === 'error') return <ErrorState message="Could not load threads." retry={retry} />;
  const { items, total, page, pageCount } = state.data;
  if (total === 0) {
    return <EmptyState message="No threads match the filters." action={{ label: 'Clear filters', onClick: onClear }} />;
  }
  return (
    <>
      <p className="count" aria-live="polite">{total} threads</p>
      <div className="table-wrap">
        <table className="threads">
          <thead>
            <tr>
              <th>Repository</th><th>Tool</th><th>PR</th><th>Type</th><th>Severity</th><th>Status</th><th>Reply</th><th>File</th><th>Date</th>
            </tr>
          </thead>
          <tbody>
            {items.map(({ thread: t, pr }) => (
              <tr key={t.id}>
                <td data-label="Repository" className="repo-pr">{t.repo}</td>
                <td data-label="Tool"><ToolBadge tool={t.tool} /></td>
                <td data-label="PR">
                  #{t.prNumber} {pr ? <span className="muted">({PR_STATE_LABEL[pr.state]})</span> : null}
                </td>
                <td data-label="Type"><span className="type-chip">{typeLabel(t.findingType)}</span></td>
                <td data-label="Severity"><span className={`sev sev-${t.severity}`}>{SEVERITY_LABEL[t.severity]}</span></td>
                <td data-label="Status">
                  <ResolutionPill thread={t} />
                </td>
                <td data-label="Reply">
                  <span className={`pill ${t.firstDevReplyAt ? 'pill-ok' : 'pill-muted'}`}>{t.firstDevReplyAt ? 'With reply' : 'No reply'}</span>
                </td>
                <td data-label="File" className="path">{t.path ? `${t.path}${t.line ? `:${t.line}` : ''}` : '—'}</td>
                <td data-label="Date" className="date-cell">
                  <a href={threadHref(t.id, filters)} aria-label={`Open thread ${t.repo} PR ${t.prNumber} from ${formatDate(t.createdAt)}`}>
                    {formatDate(t.createdAt)}
                  </a>
                  <small>{relativeTime(t.createdAt)}</small>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <nav className="pager" aria-label="Pagination">
        <button type="button" disabled={page === 0} onClick={() => onPage(page - 1)}>Previous</button>
        <span className="num">Page {page + 1} of {pageCount}</span>
        <button type="button" disabled={page >= pageCount - 1} onClick={() => onPage(page + 1)}>Next</button>
      </nav>
    </>
  );
}
