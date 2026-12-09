import { useDataSource } from '../data/DataProvider';
import { filtersFromSearch } from '@aikido-insights/domain';
import { formatDateTime, toolLabel, PR_STATE_LABEL, SEVERITY_LABEL, safeUrl, typeLabel } from './labels';
import { ToolBadge } from './ToolBadge';
import { Markdown } from './Markdown';
import { ResolutionPill } from './ResolutionPill';
import { listHref } from './router';
import { ErrorState, Loading } from './states';
import { useAsync } from './useAsync';
const ROLE_LABEL = { aikido: 'Scanner', dev: 'Developer', other_bot: 'Other bot' } as const;
export function ThreadDetail({ id, back }: { id: string; back: string }) {
  const source = useDataSource();
  const { state, retry } = useAsync(() => source.getThread(id), id);
  const backLink = <a className="back-link" href={listHref(filtersFromSearch(back))}>← Back to list</a>;
  if (state.status === 'loading') return <Loading label="Loading thread…" rows={4} />;
  if (state.status === 'error') return <ErrorState message="Could not load thread." retry={retry}>{backLink}</ErrorState>;
  if (!state.data) {
    return (
      <div className="state-card" role="status">
        <p className="state-title">The thread does not exist.</p>
        {backLink}
      </div>
    );
  }
  const { row, approximate } = state.data;
  const { thread: t, pr } = row;
  const roleLabel = (r: keyof typeof ROLE_LABEL) => (r === 'aikido' ? toolLabel(t.tool) : ROLE_LABEL[r]);
  const prUrl = safeUrl(pr?.url);
  return (
    <article aria-labelledby="thread-title">
      {backLink}
      <div className="detail-header">
        <h2 id="thread-title">
          {t.repo} · PR #{t.prNumber}
        </h2>
        <div className="badges">
          <ToolBadge tool={t.tool} />
          <span className={`sev sev-${t.severity}`}>{SEVERITY_LABEL[t.severity]}</span>
          <span className="type-chip">{typeLabel(t.findingType)}</span>
          <ResolutionPill thread={t} />
        </div>
        <dl className="meta">
          {t.path ? (<><dt>File</dt><dd className="mono">{t.path}{t.line ? `:${t.line}` : ''}</dd></>) : null}
          {pr ? (<><dt>Pull request</dt><dd>{pr.title} ({PR_STATE_LABEL[pr.state]}, author {pr.author})</dd></>) : null}
        </dl>
        {prUrl ? (
          <p>
            <a href={prUrl} target="_blank" rel="noopener noreferrer">View PR on GitHub</a>
          </p>
        ) : null}
      </div>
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
              <span className="avatar" aria-hidden="true">{roleLabel(c.role)[0]}</span>
              <div className="bubble">
                <header>
                  <strong>{c.author}</strong> <span className="role-tag">{roleLabel(c.role)}</span>
                  <time className="muted" dateTime={c.createdAt}>{formatDateTime(c.createdAt)}</time>
                  {url ? (
                    <a href={url} target="_blank" rel="noopener noreferrer">View comment on GitHub</a>
                  ) : null}
                </header>
                {c.deleted ? <p className="muted deleted">Comment deleted.</p> : <Markdown>{c.body}</Markdown>}
              </div>
            </li>
          );
        })}
      </ol>
    </article>
  );
}
