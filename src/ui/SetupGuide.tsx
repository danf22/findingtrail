import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { InsightsRun } from '@findingtrail/domain';
import type { AdminApi, ClassifyResult, GithubStatus, GitlabStatus, RepoSetting } from '../data/types';
import { MAX_CLASSIFY_PASSES } from './AddReposWizard';
import { formatCursorDate, MAX_IMPORT_PASSES, runBackfillPasses } from './backfillPasses';
import { insightsHref } from './router';
import { ErrorState, Loading } from './states';
import { useAsync } from './useAsync';

/** Id of the Repositories panel in Admin, the target of "Go to the repository table". */
export const REPOS_SECTION_ID = 'admin-repositories';
export type SetupStepId = 'connect' | 'repos' | 'backfill' | 'classify' | 'insights';
export interface SetupStep {
  id: SetupStepId;
  title: string;
  done: boolean;
  /** One line under the title: what the step does, or what was achieved. */
  detail: string;
}
interface SetupInput {
  status: GithubStatus;
  /** Connected GitLab account, if any: it also completes the connect step. */
  gitlab?: string | null;
  repos: RepoSetting[];
  runs: InsightsRun[];
  /** Replies that still need a label, not counting ones recent runs skipped or refused. `null` while it is loading. */
  unclassified?: number | null;
}
/** Repositories the backfill reads: GitHub and GitLab repos that are included, still accessible and not archived (the sync skips archived ones). */
export const syncableRepos = (repos: RepoSetting[]) => repos.filter((r) => (r.source === 'github' || r.source === 'gitlab') && r.included && r.accessState === 'ok' && !r.archived);
/** A classify run that left nothing to do. Partial passes do not make an analysis stale. */
const finishedClassify = (r: InsightsRun) => !(Number(r.stats?.remaining) > 0);
const okRuns = (runs: InsightsRun[], kind: InsightsRun['kind']) => runs.filter((r) => r.kind === kind && (r.status === 'succeeded' || r.status === 'partial'));
const latest = (runs: InsightsRun[]) => runs.reduce<string | null>((m, r) => (m === null || r.createdAt > m ? r.createdAt : m), null);
/** Number of recent classify runs whose skipped and refused threads are left out of the pending count. */
export const RECENT_CLASSIFY_RUNS = 5;
/**
 * Thread ids the guardrail refused or the classifier skipped in the last few classify runs (union, not only the
 * newest run): they stay unclassified on purpose and are tried last.
 */
export function refusedInRecentClassify(runs: InsightsRun[], n = RECENT_CLASSIFY_RUNS): Set<string> {
  const recent = runs.filter((r) => r.kind === 'classify').sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, n);
  const ids = new Set<string>();
  for (const r of recent) {
    const blocked = r.stats?.blocked;
    if (Array.isArray(blocked)) for (const b of blocked) if (typeof (b as { thread?: unknown })?.thread === 'string') ids.add((b as { thread: string }).thread);
    const skipped = r.stats?.skippedIds;
    if (Array.isArray(skipped)) for (const id of skipped) if (typeof id === 'string') ids.add(id);
  }
  return ids;
}
/** How many unclassified replies are left after dropping the ones recent runs skipped or the guardrail refused. */
export const pendingReplies = (unclassifiedIds: readonly string[], runs: InsightsRun[]) => {
  const refused = refusedInRecentClassify(runs);
  return unclassifiedIds.filter((id) => !refused.has(id)).length;
};
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const repoCount = (n: number) => plural(n, 'repository', 'repositories');
/** How many repositories are listed by name in the import step. */
const LISTED_UNFINISHED = 3;
/** Where one unfinished repository stands: its checkpoint date, or that it has not started. */
const readingStatus = (r: RepoSetting) =>
  r.syncState === 'running'
    ? `reading${r.cursor ? `, read up to ${formatCursorDate(r.cursor)}` : ''}`
    : r.cursor
      ? `read up to ${formatCursorDate(r.cursor)}`
      : 'not started';
/** Counts for the import step and its result message. A repository counts as pending until it is done or failed. */
export function importCounts(repos: RepoSetting[]) {
  const included = syncableRepos(repos);
  const done = included.filter((r) => r.syncState === 'done').length;
  const failed = included.filter((r) => r.syncState === 'error').length;
  return { total: included.length, done, failed, reading: included.length - done - failed };
}

/** Names up to LISTED_UNFINISHED repositories that are still being read, with how far each one got. */
function unfinishedDetail(included: RepoSetting[]): string {
  const open = included.filter((r) => r.syncState !== 'done' && r.syncState !== 'error');
  if (open.length === 0) return '';
  const listed = open.slice(0, LISTED_UNFINISHED).map((r) => `${r.fullName.split('/').slice(-1)[0]}: ${readingStatus(r)}`);
  const more = open.length > listed.length ? ` and ${open.length - listed.length} more` : '';
  return ` Still reading: ${listed.join('; ')}${more}. Large repositories pause; the oldest merge requests are read first. Press Import history again to continue.`;
}
/** The setup steps in order, with their state derived from what is already stored. */
export function setupSteps({ status, repos, runs, unclassified = 0, gitlab = null }: SetupInput): SetupStep[] {
  const classifyRuns = okRuns(runs, 'classify');
  // The analysis is current when it ran after the last classification that finished its work.
  const lastClassify = latest(classifyRuns.filter(finishedClassify));
  const checking = unclassified === null && classifyRuns.length > 0;
  const insightsCurrent = okRuns(runs, 'insights').some((r) => lastClassify === null || r.createdAt > lastClassify);
  const replies = (n: number) => `${n} ${n === 1 ? 'reply' : 'replies'}`;
  const included = syncableRepos(repos);
  const synced = included.filter((r) => r.syncState === 'done').length;
  const failed = included.filter((r) => r.syncState === 'error').length;
  const accounts = status.installations.map((i) => i.account).filter(Boolean);
  return [
    {
      id: 'connect',
      title: 'Connect GitHub or GitLab',
      done: status.connected || Boolean(gitlab),
      detail:
        status.connected || gitlab
          ? `Connected to ${[...(status.connected ? [accounts.length ? accounts.join(', ') : 'GitHub'] : []), ...(gitlab ? [`GitLab (${gitlab})`] : [])].join(' and ')}.`
          : 'Install the read-only FindingTrail GitHub App on your account or organization. It reads pull request comments only. For GitLab, add a read-only token under Advanced options. Slack notifications for new findings are optional and also live there.',
    },
    {
      id: 'repos',
      title: 'Choose repositories',
      done: included.length > 0,
      detail: included.length
        ? `${repoCount(included.length)} included.`
        : 'Tick the repositories of your installation in the table below, or add any public GitHub repository by name or URL.',
    },
    {
      id: 'backfill',
      title: 'Import history',
      done: included.length > 0 && synced === included.length,
      detail:
        included.length === 0
          ? 'Reads the past pull request comments of the included repositories.'
          : `${synced} of ${repoCount(included.length)} imported${failed ? `, ${failed} with errors (see Sync below)` : ''}.${unfinishedDetail(included)}`,
    },
    {
      id: 'classify',
      title: 'Classify replies',
      done: classifyRuns.length > 0 && unclassified === 0,
      detail: checking
        ? 'Checking which replies are not classified yet…'
        : classifyRuns.length > 0 && unclassified !== null && unclassified > 0
          ? `${replies(unclassified)} from new pull requests or repositories are not classified yet.`
          : 'The AI labels each developer reply: fixed, false positive, risk accepted, question or other.',
    },
    {
      id: 'insights',
      title: 'Generate analysis',
      done: insightsCurrent && unclassified === 0,
      detail: checking
        ? 'Waiting for the reply check above…'
        : okRuns(runs, 'insights').length > 0 && !insightsCurrent
          ? 'Replies were classified after the last analysis: generate a new one to include them.'
          : 'The AI rates each scanner and suggests what to tune. The report appears in Insights.',
    },
  ];
}

const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');
type Notice = { ok: boolean; text: string } | null;

/**
 * Step-by-step card at the top of Admin for first-time setup: connect GitHub, choose repositories, import history,
 * classify replies, generate the analysis. Each step's state comes from stored data, so it survives reloads. The
 * full panels below stay available; the guide collapses to one line once every step is done.
 */
export function SetupGuide({
  api,
  repos,
  listRuns,
  listUnclassified = async () => [],
  version,
  onChanged,
  readOnly,
  onAddRepos,
  reposFailed = false,
  retryRepos,
}: {
  api: AdminApi;
  repos: RepoSetting[] | null;
  listRuns: () => Promise<InsightsRun[]>;
  /** Ids of threads with a developer reply and no classification. */
  listUnclassified?: () => Promise<string[]>;
  version: number;
  onChanged: () => void;
  readOnly: boolean;
  /** Opens the guided "Add repositories" flow. */
  onAddRepos?: () => void;
  /** The repository list failed to load (the guide cannot tell which steps are done). */
  reposFailed?: boolean;
  retryRepos?: () => void;
}) {
  const loaded = useAsync(() => Promise.all([api.getGithubStatus(), listRuns(), (api.getGitlabStatus?.() ?? Promise.resolve(null)).catch(() => null)]), `setup:${version}`);
  // The unclassified count reads every thread: loaded on its own so a slow or failed read never hides the guide.
  const pendingIds = useAsync(() => listUnclassified(), `setup-pending:${version}`);
  // Keep the last answer while a reload runs, so the card does not flash after every action.
  const [data, setData] = useState<[GithubStatus, InsightsRun[], GitlabStatus | null] | null>(null);
  // `null` until the first count arrives, so a slow count is never read as "nothing pending".
  const [unclassifiedIds, setUnclassifiedIds] = useState<string[] | null>(null);
  // The repository list is `null` in the parent while it reloads: keep the last one so the card stays mounted.
  const [keptRepos, setKeptRepos] = useState<RepoSetting[] | null>(repos);
  useEffect(() => {
    if (repos) setKeptRepos(repos);
  }, [repos]);
  useEffect(() => {
    if (loaded.state.status === 'ready') setData(loaded.state.data);
  }, [loaded.state]);
  useEffect(() => {
    if (pendingIds.state.status === 'ready') setUnclassifiedIds(pendingIds.state.data);
  }, [pendingIds.state]);
  const [busy, setBusy] = useState(false);
  const [pass, setPass] = useState(0);
  const [notice, setNotice] = useState<Notice>(null);
  const [publicInput, setPublicInput] = useState('');
  const shownRepos = repos ?? keptRepos;
  if (!data || !shownRepos) {
    return (
      <section className="panel admin-section setup-guide" aria-label="Setup guide">
        <h3>Set up your repositories</h3>
        {loaded.state.status === 'error' || reposFailed ? (
          <ErrorState
            message="Could not load the setup steps."
            retry={() => {
              if (loaded.state.status === 'error') loaded.retry();
              if (reposFailed) retryRepos?.();
            }}
          />
        ) : (
          <Loading label="Loading the setup steps" rows={2} />
        )}
      </section>
    );
  }
  const [status, runs, gl] = data;
  // A failed count falls back to "none pending" so the guide still works; a count that is loading stays `null`.
  const pending = unclassifiedIds ?? (pendingIds.state.status === 'error' ? [] : null);
  const steps = setupSteps({ status, repos: shownRepos, runs, unclassified: pending === null ? null : pendingReplies(pending, runs), gitlab: gl?.connected ? gl.account : null });
  const doneCount = steps.filter((s) => s.done).length;
  const current = steps.find((s) => !s.done) ?? null;

  async function act(fn: () => Promise<string | void>) {
    setBusy(true);
    setNotice(null);
    try {
      const text = await fn();
      if (text) setNotice({ ok: true, text });
    } catch (e) {
      setNotice({ ok: false, text: message(e) });
    } finally {
      setBusy(false);
      onChanged();
    }
  }
  const connect = () =>
    act(async () => {
      window.location.assign(await api.startGithubConnect());
    });
  const syncList = () =>
    act(async () => {
      const r = await api.syncRepos();
      return `Repository list updated: ${r.accessible} accessible, ${r.added} new. Tick the ones to track in the table below.`;
    });
  const addPublic = (e: FormEvent) => {
    e.preventDefault();
    void act(async () => {
      const name = await api.addPublicRepo(publicInput.trim());
      setPublicInput('');
      return `Added ${name}.`;
    });
  };
  const backfill = () =>
    act(async () => {
      // Same loop as the classify step: capped passes, stopping when a pass moves no repository.
      const names = syncableRepos(shownRepos).map((x) => x.fullName);
      const r = await runBackfillPasses(api, names, setPass).finally(() => setPass(0));
      let counts = importCounts(shownRepos);
      try {
        counts = importCounts(await api.listRepoSettings());
      } catch {
        // Keep the counts from the last known list; the message below never claims more than they show.
        counts = { ...counts, reading: Math.max(counts.reading, r.status === 'partial' ? r.remaining.length : 0) };
      }
      const failedText = counts.failed ? `${counts.failed} with errors (see Sync below)` : '';
      if (counts.reading === 0 && counts.failed === 0 && r.status === 'ok') return 'History imported.';
      if (counts.reading === 0) return `Imported ${counts.done} of ${repoCount(counts.total)}; ${failedText}.`;
      return `Imported ${counts.done} of ${repoCount(counts.total)}; ${counts.reading} still reading (oldest merge requests are read first, recent ones come last).${failedText ? ` ${failedText}.` : ''} Press Import history again to continue.`;
    });
  const classify = () =>
    act(async () => {
      // Same loop as the Add repositories wizard: capped passes, stopping when a pass makes no progress.
      let classified = 0;
      let last: ClassifyResult | null = null;
      try {
        for (let n = 1; n <= MAX_CLASSIFY_PASSES; n++) {
          setPass(n);
          last = await api.classifyReplies();
          classified += last.classified;
          if (last.status !== 'partial' || last.remaining === 0 || last.classified === 0) break;
        }
      } finally {
        setPass(0);
      }
      const left = last?.remaining ?? 0;
      const skipped = last?.skipped ?? 0;
      return `Classified ${plural(classified, 'reply', 'replies')}; ${left} left; ${skipped} skipped on purpose.${left > 0 ? ' Press Classify replies again to continue.' : ''}`;
    });
  const insights = () =>
    act(async () => {
      await api.generateInsights({});
      return 'Analysis ready. Open Insights to read it.';
    });

  const actions: Record<SetupStepId, ReactNode> = {
    connect: status.configured ? (
      <button type="button" className="btn-primary" onClick={() => void connect()} disabled={busy}>{busy ? 'Opening GitHub…' : 'Connect GitHub'}</button>
    ) : (
      <p className="panel-note">GitHub sync is not set up for this deployment.</p>
    ),
    repos: (
      <>
        <div className="setup-actions">
          <button type="button" onClick={() => void syncList()} disabled={busy}>Load my repositories</button>
          <button type="button" className="btn-link" onClick={() => {
              const el = document.getElementById(REPOS_SECTION_ID);
              // The table lives in Advanced options: open them first.
              const box = el?.closest('details');
              if (box && !box.open) box.open = true;
              window.setTimeout(() => el?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }), 0);
            }}>
            Go to the repository table
          </button>
        </div>
        <form className="setup-public" onSubmit={addPublic}>
          <label htmlFor="setup-public-repo">Or add a public repository</label>
          <div className="setup-actions">
            <input
              id="setup-public-repo"
              type="text"
              placeholder="owner/repo or https://github.com/owner/repo"
              value={publicInput}
              onChange={(e) => setPublicInput(e.target.value)}
            />
            <button type="submit" disabled={busy || publicInput.trim() === ''}>Add</button>
          </div>
          <p className="panel-note">Public repositories outside your installation are refreshed every 6 hours and get no live updates.</p>
        </form>
      </>
    ),
    backfill: <button type="button" className="btn-primary" onClick={() => void backfill()} disabled={busy}>{busy ? `Importing…${pass > 0 ? ` (pass ${pass} of ${MAX_IMPORT_PASSES})` : ''}` : 'Import history'}</button>,
    classify: <button type="button" className="btn-primary" onClick={() => void classify()} disabled={busy || (pending === null && okRuns(runs, 'classify').length > 0)}>{busy ? `Classifying…${pass > 1 ? ` (pass ${pass})` : ''}` : 'Classify replies'}</button>,
    insights: (
      <div className="setup-actions">
        <button type="button" className="btn-primary" onClick={() => void insights()} disabled={busy}>{busy ? 'Generating…' : 'Generate analysis'}</button>
        <a href={insightsHref()} className="btn-link">Open Insights</a>
      </div>
    ),
  };

  const list = (
    <ol className="setup-steps">
      {steps.map((s, i) => {
        const active = current?.id === s.id;
        return (
          <li key={s.id} className={`setup-step${s.done ? ' is-done' : ''}${active ? ' is-active' : ''}`} aria-current={active ? 'step' : undefined}>
            <span className="setup-mark" aria-hidden="true">{s.done ? '✓' : i + 1}</span>
            <div>
              <strong>{s.title}</strong>
              <span className="sr-only">{s.done ? ' (done)' : active ? ' (next)' : ''}</span>
              <p className="panel-note">{s.detail}</p>
              {active && !readOnly ? <div className="setup-body">{actions[s.id]}</div> : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
  const feedback = notice ? <p role={notice.ok ? 'status' : 'alert'} className={notice.ok ? 'status-ok' : 'status-error'}>{notice.text}</p> : null;

  if (!current) {
    return (
      <section className="panel admin-section setup-guide" aria-label="Setup guide">
        <details>
          <summary><strong>Setup complete</strong> <span className="muted">· {doneCount} of {steps.length} steps</span></summary>
          {list}
        </details>
        {!readOnly && onAddRepos ? (
          <p className="setup-more">
            <button type="button" className="btn-primary" onClick={onAddRepos}>Add more repositories</button>
          </p>
        ) : null}
        {feedback}
      </section>
    );
  }
  return (
    <section className="panel admin-section setup-guide" aria-label="Setup guide">
      <h3>Set up your repositories</h3>
      <p className="panel-note">
        Step {steps.indexOf(current) + 1} of {steps.length}. {readOnly ? 'An admin completes these steps.' : 'Follow the steps in order; the panels below hold the same actions with more options.'}
      </p>
      <div className="setup-meter" role="progressbar" aria-label="Setup progress" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={doneCount}>
        <span style={{ width: `${(doneCount / steps.length) * 100}%` }} />
      </div>
      {list}
      {feedback}
    </section>
  );
}
