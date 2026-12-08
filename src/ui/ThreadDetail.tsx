import { useDataSource } from '../data/DataProvider';
import { filtersFromSearch } from '@aikido-insights/domain';
import { formatDateTime, PR_STATE_LABEL, SEVERITY_LABEL, safeUrl, typeLabel } from './labels';
import { Markdown } from './Markdown';
import { listHref } from './router';
import { useAsync } from './useAsync';
const ROLE_LABEL = { aikido: 'Aikido', dev: 'Dev', other_bot: 'Other bot' } as const;
export function ThreadDetail({ id, back }: { id: string; back: string }) {
  const source = useDataSource();
  const { state, retry } = useAsync(() => source.getThread(id), id);
  const backLink = <a href={listHref(filtersFromSearch(back))}>← Back to list</a>;
  if (state.status === 'loading') return <p role="status">Loading thread…</p>;
  if (state.status === 'error') {
    return (
      <div role="alert">
        <p>Could not load thread.</p>
        <button type="button" onClick={retry}>Retry</button> {backLink}
      </div>
    );
  }
  if (!state.data) {
    return (
      <p role="status">
        The thread does not exist. {backLink}
      </p>
    );
  }
  const { row, approximate } = state.data;
  const { thread: t, pr } = row;
  const prUrl = safeUrl(pr?.url);
  return (
    <article aria-labelledby="thread-title">
      <p>{backLink}</p>
      <h2 id="thread-title">
        {t.repo} · PR #{t.prNumber}
      </h2>
      <dl className="meta">
        <dt>Type</dt><dd>{typeLabel(t.findingType)}</dd>
        <dt>Severity</dt><dd>{SEVERITY_LABEL[t.severity]}</dd>
        <dt>Status</dt><dd>{t.resolved ? 'Resolved' : 'Open'}</dd>
        {t.path ? (<><dt>File</dt><dd>{t.path}{t.line ? `:${t.line}` : ''}</dd></>) : null}
        {pr ? (<><dt>Pull request</dt><dd>{pr.title} ({PR_STATE_LABEL[pr.state]}, author {pr.author})</dd></>) : null}
      </dl>
      {prUrl ? (
        <p>
          <a href={prUrl} target="_blank" rel="noopener noreferrer">View PR on GitHub</a>
        </p>
      ) : null}
      {approximate ? (
        <p className="notice" role="note">
          Approximate association: conversation comments are assigned to the thread in chronological order and may not match exactly.
        </p>
      ) : null}
      <ol className="conversation" aria-label="Conversation">
        {row.comments.map((c) => {
          const url = safeUrl(c.url);
          return (
            <li key={c.githubId} className={`comment role-${c.role}`}>
              <header>
                <strong>{c.author}</strong> <span className="muted">({ROLE_LABEL[c.role]})</span>{' '}
                <time dateTime={c.createdAt}>{formatDateTime(c.createdAt)}</time>
                {url ? (
                  <>
                    {' '}
                    <a href={url} target="_blank" rel="noopener noreferrer">View comment on GitHub</a>
                  </>
                ) : null}
              </header>
              {c.deleted ? <p className="muted">Comment deleted.</p> : <Markdown>{c.body}</Markdown>}
            </li>
          );
        })}
      </ol>
    </article>
  );
}
