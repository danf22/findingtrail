import { isResolvable, type RowThread } from '@aikido-insights/domain';
/** Resolution badge; conversation threads cannot be resolved in GitHub. */
export function ResolutionPill({ thread }: { thread: Pick<RowThread, 'kind' | 'resolved'> }) {
  if (!isResolvable(thread)) return <span className="pill pill-muted">Not resolvable</span>;
  return <span className={`pill ${thread.resolved ? 'pill-ok' : 'pill-open'}`}>{thread.resolved ? 'Resolved' : 'Open'}</span>;
}
