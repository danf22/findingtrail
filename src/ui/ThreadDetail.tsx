import { useState } from 'react';
import { useDataSource } from '../data/DataProvider';
import { filtersFromSearch, isReplyLabel, type ReplyClassification } from '@findingtrail/domain';
import type { Role } from '../auth/authClient';
import { CLASSIFICATION_LABEL, formatDateTime, isGitlabRepo, providerName, toolLabel, PR_STATE_LABEL, SEVERITY_LABEL, safeUrl, typeLabel } from './labels';
import { ToolBadge } from './ToolBadge';
import { Markdown } from './Markdown';
import { ResolutionPill } from './ResolutionPill';
import { listHref } from './router';
import { ErrorState, Loading } from './states';
import { useAsync } from './useAsync';
const ROLE_LABEL = { aikido: 'Scanner', dev: 'Developer', other_bot: 'Other bot' } as const;
function classificationSource(c: ReplyClassification): string {
  return c.source === 'admin' ? `Admin${c.correctedAt ? `, ${formatDateTime(c.correctedAt)}` : ''}` : 'AI';
}
export function ThreadDetail({ id, back, role }: { id: string; back: string; role?: Role }) {
  const source = useDataSource();
  const [correcting, setCorrecting] = useState(false);
  const [correctError, setCorrectError] = useState<string | null>(null);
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
  const classification = row.classification;
  const hasDevReply = row.comments.some((c) => c.role === 'dev' && !c.deleted);
  const admin = role === 'admin' ? source.admin : undefined;
  async function correct(value: string) {
    if (!admin || !isReplyLabel(value)) return;
    setCorrecting(true);
    setCorrectError(null);
    try {
      await admin.correctClassification(t.id, value);
      retry();
    } catch (e) {
      setCorrectError(e instanceof Error ? e.message : 'Could not save the change.');
    } finally {
      setCorrecting(false);
    }
  }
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
        {/* The label classifies what a developer answered: without a reply there is nothing to label or change. */}
        {(classification || admin) && (hasDevReply || classification) ? (
          <div className="reply-type" aria-label="Reply type">
            {classification ? (
              <p>
                <strong>Reply type:</strong>{' '}
                <span className={`reply-chip reply-${classification.label}`}>{CLASSIFICATION_LABEL[classification.label]}</span>{' '}
                <span className="muted">
                  {Math.round(classification.confidence * 100)}% confidence · {classificationSource(classification)}
                </span>
              </p>
            ) : (
              <p className="muted">Reply type: not classified yet.</p>
            )}
            {!hasDevReply ? <p className="muted">No developer reply on this thread.</p> : null}
            {admin && hasDevReply ? (
              <>
                <label className="reply-correct">
                  Change reply label
                  <select value={classification?.label ?? ''} disabled={correcting} onChange={(e) => void correct(e.target.value)}>
                    <option value="" disabled>Choose…</option>
                    {Object.entries(CLASSIFICATION_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </label>
                <p className="panel-note reply-correct-note">
                  Only changes how FindingTrail counts this reply (false-positive rate, cost, Insights). Nothing is changed on {providerName(row.thread.repo)}, and the AI will not overwrite it.
                </p>
              </>
            ) : null}
            {correctError ? <p role="alert" className="status-error">{correctError}</p> : null}
          </div>
        ) : null}
        {prUrl ? (
          <p>
            <a href={prUrl} target="_blank" rel="noopener noreferrer">{isGitlabRepo(row.thread.repo) ? 'View merge request on GitLab' : 'View PR on GitHub'}</a>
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
                    <a href={url} target="_blank" rel="noopener noreferrer">View comment on {providerName(row.thread.repo)}</a>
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
