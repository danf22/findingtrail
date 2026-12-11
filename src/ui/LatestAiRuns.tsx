import type { InsightsRun } from '@findingtrail/domain';
import { guardrailSummary, runErrorLabel } from './guardrailLabels';
import { formatDateTime, relativeTime } from './labels';
import { insightsHref } from './router';
import { ErrorState, Loading } from './states';
import { useAsync } from './useAsync';

const STATUS_LABEL: Record<InsightsRun['status'], string> = { running: 'Running', succeeded: 'Succeeded', partial: 'Partial', failed: 'Failed' };
const STATUS_CLASS: Record<InsightsRun['status'], string> = { running: 'pill-muted', succeeded: 'pill-ok', partial: 'pill-open', failed: 'pill-open' };
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const SUMMARY_CHARS = 240;

/** Newest run of a kind (runs arrive newest first, but order is not assumed). */
export const latestRun = (runs: InsightsRun[], kind: InsightsRun['kind']): InsightsRun | null =>
  runs.filter((r) => r.kind === kind).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;

/** One line of what a run produced: replies classified, or the opening of the report summary. */
export function runOutcome(run: InsightsRun): string {
  if (run.status === 'running') return 'In progress.';
  if (run.status === 'failed') return runErrorLabel(run.errorCode) || 'The run failed.';
  if (run.kind === 'classify') {
    const done = num(run.stats.classified) ?? 0;
    const left = num(run.stats.remaining) ?? 0;
    return `${done} ${done === 1 ? 'reply' : 'replies'} classified${left ? `, ${left} left` : ''}.`;
  }
  const summary = run.report?.summary ?? '';
  return summary.length > SUMMARY_CHARS ? `${summary.slice(0, SUMMARY_CHARS).trimEnd()}…` : summary || 'Report generated.';
}

function RunCard({ title, run, empty }: { title: string; run: InsightsRun | null; empty: string }) {
  const guard = run ? guardrailSummary(run.stats) : null;
  return (
    <article className="latest-run" aria-label={title}>
      <h4>{title}</h4>
      {run ? (
        <>
          <p className="latest-run-meta">
            <span className={`pill ${STATUS_CLASS[run.status]}`}>{STATUS_LABEL[run.status]}</span>{' '}
            <time dateTime={run.createdAt} title={formatDateTime(run.createdAt)}>{relativeTime(run.createdAt) || formatDateTime(run.createdAt)}</time>
            {' · '}
            {run.trigger === 'schedule' ? 'scheduled' : 'manual'}
            {' · '}
            <span className="muted">{run.modelId}</span>
          </p>
          <p>{runOutcome(run)}</p>
          {guard ? <p className="panel-note">Guardrail: {guard}</p> : null}
        </>
      ) : (
        <p className="panel-note">{empty}</p>
      )}
    </article>
  );
}

/** The latest reply classification and the latest analysis, outside Advanced options. */
export function LatestAiRuns({ listRuns, version }: { listRuns: () => Promise<InsightsRun[]>; version: number }) {
  const runs = useAsync(() => listRuns(), `latest-runs:${version}`);
  return (
    <section className="panel admin-section" aria-label="Latest AI runs">
      <div className="wizard-head">
        <h3>Latest AI runs</h3>
        <a href={insightsHref()} className="btn-link">Open Insights</a>
      </div>
      {runs.state.status === 'loading' ? <Loading label="Loading the latest AI runs" rows={2} /> : null}
      {runs.state.status === 'error' ? <ErrorState message="Could not load the latest AI runs." retry={runs.retry} /> : null}
      {runs.state.status === 'ready' ? (
        <div className="latest-runs">
          <RunCard title="Analysis" run={latestRun(runs.state.data, 'insights')} empty="No analysis yet." />
          <RunCard title="Reply classification" run={latestRun(runs.state.data, 'classify')} empty="No replies classified yet." />
        </div>
      ) : null}
    </section>
  );
}
