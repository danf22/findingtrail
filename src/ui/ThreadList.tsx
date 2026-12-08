import type { Page } from '../data';
import type { ThreadFilters, ThreadRow } from '@aikido-insights/domain';
import { formatDate, PR_STATE_LABEL, SEVERITY_LABEL, typeLabel } from './labels';
import { threadHref } from './router';
import type { AsyncState } from './useAsync';
export function ThreadList({
  state,
  retry,
  filters,
  onPage,
}: {
  state: AsyncState<Page<ThreadRow>>;
  retry: () => void;
  filters: ThreadFilters;
  onPage: (page: number) => void;
}) {
  if (state.status === 'loading') return <p role="status">Loading threads…</p>;
  if (state.status === 'error') {
    return (
      <div role="alert">
        <p>Could not load threads.</p>
        <button type="button" onClick={retry}>Retry</button>
      </div>
    );
  }
  const { items, total, page, pageCount } = state.data;
  if (total === 0) return <p role="status">No threads match the filters.</p>;
  return (
    <>
      <p className="count" aria-live="polite">{total} threads</p>
      <table className="threads">
        <thead>
          <tr>
            <th>Repository</th><th>PR</th><th>Type</th><th>Severity</th><th>Status</th><th>Reply</th><th>File</th><th>Date</th>
          </tr>
        </thead>
        <tbody>
          {items.map(({ thread: t, pr }) => (
            <tr key={t.id}>
              <td data-label="Repository">{t.repo}</td>
              <td data-label="PR">
                #{t.prNumber} {pr ? <span className="muted">({PR_STATE_LABEL[pr.state]})</span> : null}
              </td>
              <td data-label="Type">{typeLabel(t.findingType)}</td>
              <td data-label="Severity"><span className={`sev sev-${t.severity}`}>{SEVERITY_LABEL[t.severity]}</span></td>
              <td data-label="Status">{t.resolved ? 'Resolved' : 'Open'}</td>
              <td data-label="Reply">{t.firstDevReplyAt ? 'With reply' : 'No reply'}</td>
              <td data-label="File">{t.path ? `${t.path}${t.line ? `:${t.line}` : ''}` : '—'}</td>
              <td data-label="Date">
                <a href={threadHref(t.id, filters)} aria-label={`Open thread ${t.repo} PR ${t.prNumber} from ${formatDate(t.createdAt)}`}>
                  {formatDate(t.createdAt)}
                </a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <nav className="pager" aria-label="Pagination">
        <button type="button" disabled={page === 0} onClick={() => onPage(page - 1)}>Previous</button>
        <span>Page {page + 1} of {pageCount}</span>
        <button type="button" disabled={page >= pageCount - 1} onClick={() => onPage(page + 1)}>Next</button>
      </nav>
    </>
  );
}
