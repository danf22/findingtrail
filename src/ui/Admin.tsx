import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { Role } from '../auth/authClient';
import { useDataSource } from '../data/DataProvider';
import type { AdminApi, AiSettings, AiTestResult, RepoSetting } from '../data/types';
import {
  AI_MODELS,
  clampMaxTokens,
  DEMO_MODEL_ID,
  MAX_CHAT_DAILY_LIMIT,
  MAX_CHAT_GLOBAL_DAILY_LIMIT,
  MIN_CHAT_DAILY_LIMIT,
  MIN_CHAT_GLOBAL_DAILY_LIMIT,
  MAX_AI_MAX_TOKENS,
  MIN_AI_MAX_TOKENS,
  COST_CURRENCIES,
  COST_MINUTES,
  COST_RATE,
  DEFAULT_COST,
  type CostSettings,
  type InsightsRun,
  type ToolConfig,
} from '@findingtrail/domain';
import { hasInstallReturn } from './router';
import { EmptyState, ErrorState, Loading } from './states';
import { ToolBadge } from './ToolBadge';
import { useAsync } from './useAsync';
import { AiRunList } from './AiRunList';
import { REPOS_SECTION_ID, SetupGuide } from './SetupGuide';
import { AddReposWizard } from './AddReposWizard';
import { formatCursorDate, MAX_IMPORT_PASSES, runBackfillPasses } from './backfillPasses';
import { LatestAiRuns } from './LatestAiRuns';
import { SlackCard } from './SlackCard';
import { GitlabAccountsCard } from './GitlabAccountsCard';
import { NonDeveloperAccountsCard } from './NonDeveloperAccountsCard';
const WIZARD_ID = 'admin-add-repos';
const ADVANCED_KEY = 'findingtrail-admin-advanced';
const readAdvanced = () => {
  try {
    return window.localStorage.getItem(ADVANCED_KEY) === '1';
  } catch {
    return false;
  }
};

const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');
/** ", read N merge requests, M without notes skipped" for a run that reported them; empty otherwise. */
const runCounts = (run: { progress?: { mergeRequests?: number; skippedEmpty?: number } }) =>
  run.progress?.mergeRequests === undefined ? '' : `, read ${run.progress.mergeRequests} merge requests${run.progress.skippedEmpty ? `, ${run.progress.skippedEmpty} without notes skipped` : ''}`;
const formatDate = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-US') : 'Never');
const ACCESS_LABEL: Record<RepoSetting['accessState'], string> = { ok: 'OK', no_access: 'No access', not_public: 'No longer public' };

interface Completion {
  account: string | null;
  repositories: number;
}

/**
 * Reads the install return (`installation_id`, `state`) from the query string, removes it from the URL and
 * completes the connection. Stripping the query first makes a repeated effect run (React StrictMode) a no-op,
 * so the backend is called once.
 */
function completeInstallReturn(api: AdminApi): Promise<Completion> | null {
  if (!hasInstallReturn(window.location.search)) return null;
  const params = new URLSearchParams(window.location.search);
  const state = params.get('state') ?? '';
  const id = Number(params.get('installation_id'));
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.hash}`);
  return Number.isSafeInteger(id) && id > 0 ? api.completeGithubConnect(id, state) : Promise.reject(new Error('invalid'));
}

export function Admin({ role }: { role?: Role }) {
  const source = useDataSource();
  if (role !== 'admin' && role !== 'auditor') return <p role="alert">Admins only.</p>;
  if (!source.admin) return <p role="status">Admin tools are not available for this data source.</p>;
  return (
    <AdminPanel
      api={source.admin}
      readOnly={role === 'auditor'}
      listRuns={() => source.listInsightsRuns()}
      listUnclassified={async () => (await source.listAllThreadRows({ unclassified: true })).map((r) => r.thread.id)}
    />
  );
}

function Section({ title, children, id }: { title: string; children: ReactNode; id?: string }) {
  return (
    <section className="panel admin-section" aria-label={title} id={id}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function AdminPanel({
  api,
  readOnly,
  listRuns,
  listUnclassified,
}: {
  api: AdminApi;
  readOnly: boolean;
  listRuns: () => Promise<InsightsRun[]>;
  listUnclassified: () => Promise<string[]>;
}) {
  const [version, setVersion] = useState(0);
  const reload = () => setVersion((v) => v + 1);
  const repos = useAsync(() => api.listRepoSettings(), `repos:${version}`);
  const [adding, setAdding] = useState(false);
  const gitlab = useAsync(() => api.getGitlabStatus(), `gitlab-panel:${version}`);
  const openWizard = () => {
    setAdding(true);
    window.setTimeout(() => document.getElementById(WIZARD_ID)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }), 0);
  };
  const repoList = repos.state.status === 'ready' ? repos.state.data : null;
  // Advanced options start closed; the choice is remembered. A return from the GitHub App install opens them so
  // the connection result is visible.
  const [advanced, setAdvanced] = useState(() => readAdvanced() || hasInstallReturn(window.location.search));
  const toggleAdvanced = (open: boolean) => {
    setAdvanced(open);
    try {
      window.localStorage.setItem(ADVANCED_KEY, open ? '1' : '0');
    } catch {
      // storage unavailable: the choice lasts for this page only
    }
  };
  return (
    <div className="admin">
      <h2>Admin</h2>
      {readOnly ? (
        <p role="status" className="panel-note" data-testid="read-only-banner">
          <strong>Read-only access.</strong> You can see every admin setting and result, but you cannot change settings or start actions.
        </p>
      ) : null}
      <SetupGuide
        api={api}
        repos={repos.state.status === 'ready' ? repos.state.data : null}
        listRuns={listRuns}
        listUnclassified={listUnclassified}
        version={version}
        onChanged={reload}
        readOnly={readOnly}
        onAddRepos={openWizard}
        reposFailed={repos.state.status === 'error'}
        retryRepos={repos.retry}
      />
      {adding && !readOnly && repoList ? (
        <div id={WIZARD_ID}>
          <AddReposWizard api={api} repos={repoList} onChanged={reload} onClose={() => setAdding(false)} gitlab={gitlab.state.status === 'ready' && gitlab.state.data.connected} />
        </div>
      ) : null}
      <LatestAiRuns listRuns={listRuns} version={version} />
      <details className="admin-advanced" open={advanced} onToggle={(e) => toggleAdvanced(e.currentTarget.open)}>
        <summary>
          <strong>Advanced options</strong>
          <span className="panel-note">GitHub connection, repository table, sync state, scanner tools, Slack notifications, AI and assistant settings</span>
        </summary>
        <div className="admin">
          <ConnectionCard api={api} onChanged={reload} readOnly={readOnly} />
          <GitlabCard api={api} onChanged={reload} readOnly={readOnly} />
          <GitlabAccountsCard api={api} readOnly={readOnly} />
          <NonDeveloperAccountsCard api={api} readOnly={readOnly} />
          <SlackCard api={api} readOnly={readOnly} />
          <Section title="Repositories" id={REPOS_SECTION_ID}>
            {readOnly || adding ? null : (
              <p>
                <button type="button" className="btn-primary" onClick={openWizard}>Add repositories</button>
              </p>
            )}
            <RepositoriesTable api={api} state={repos.state} retry={repos.retry} onChanged={reload} readOnly={readOnly} />
          </Section>
          <Section title="Sync">
            <SyncPanel api={api} repos={repos.state.status === 'ready' ? repos.state.data : []} onChanged={reload} version={version} readOnly={readOnly} />
          </Section>
          <Section title="Settings">
            <SettingsPanel api={api} onChanged={reload} readOnly={readOnly} />
          </Section>
          <Section title="Cost assumptions">
            <CostSection api={api} readOnly={readOnly} />
          </Section>
          <Section title="AI analysis">
            <AiSection api={api} readOnly={readOnly} />
          </Section>
          <Section title="Assistant">
            <AssistantSection api={api} readOnly={readOnly} />
          </Section>
        </div>
      </details>
    </div>
  );
}

function ConnectionCard({ api, onChanged, readOnly }: { api: AdminApi; onChanged: () => void; readOnly: boolean }) {
  const [version, setVersion] = useState(0);
  const status = useAsync(() => api.getGithubStatus(), `status:${version}`);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: true; text: string } | { ok: false; text: string } | null>(null);
  useEffect(() => {
    if (readOnly) return;
    const pending = completeInstallReturn(api);
    if (!pending) return;
    setBusy(true);
    pending.then(
      (r) => {
        setResult({ ok: true, text: `Connected${r.account ? ` to ${r.account}` : ''}. ${r.repositories} repositories accessible.` });
        setVersion((v) => v + 1);
        onChanged();
      },
      () => setResult({ ok: false, text: 'Could not complete the GitHub connection. Start again with Connect GitHub.' }),
    ).finally(() => setBusy(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  async function connect() {
    setBusy(true);
    setResult(null);
    try {
      window.location.assign(await api.startGithubConnect());
    } catch (e) {
      setResult({ ok: false, text: message(e) });
      setBusy(false);
    }
  }
  return (
    <Section title="GitHub connection">
      {status.state.status === 'loading' ? <Loading label="Loading connection status" rows={1} /> : null}
      {status.state.status === 'error' ? <ErrorState message="Could not load the connection status." retry={status.retry} /> : null}
      {status.state.status === 'ready' ? (
        <>
          {!status.state.data.configured ? (
            <p className="panel-note">GitHub sync is not set up for this deployment, so Connect GitHub is unavailable. Demo data keeps working.</p>
          ) : status.state.data.connected ? (
            <ul className="admin-list">
              {status.state.data.installations.map((i) => (
                <li key={i.installationId}>
                  <strong>{i.account ?? 'Unknown account'}</strong>
                  {i.repositorySelection ? ` (${i.repositorySelection} repositories)` : ''}
                  {i.suspended ? ' - suspended' : ''}
                </li>
              ))}
            </ul>
          ) : (
            <p className="panel-note">Not connected. Install the read-only GitHub App to choose which repositories to track.</p>
          )}
          {readOnly ? null : (
            <button type="button" className="btn-primary" onClick={connect} disabled={busy || !status.state.data.configured}>
              {busy ? 'Working…' : 'Connect GitHub'}
            </button>
          )}
        </>
      ) : null}
      {result ? (
        <p role={result.ok ? 'status' : 'alert'} className={result.ok ? 'status-ok' : 'status-error'}>{result.text}</p>
      ) : null}
    </Section>
  );
}

/** GitLab: one host and one read-only token, kept in SSM by the sync function. */
function GitlabCard({ api, onChanged, readOnly }: { api: AdminApi; onChanged: () => void; readOnly: boolean }) {
  const [version, setVersion] = useState(0);
  const status = useAsync(() => api.getGitlabStatus(), `gitlab:${version}`);
  const [host, setHost] = useState('https://gitlab.com');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  async function run(fn: () => Promise<string>) {
    setBusy(true);
    setNotice(null);
    try {
      setNotice({ ok: true, text: await fn() });
      setVersion((v) => v + 1);
      onChanged();
    } catch (e) {
      setNotice({ ok: false, text: message(e) });
    } finally {
      setBusy(false);
    }
  }
  const connect = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const r = await api.connectGitlab(host.trim(), token.trim());
      setToken('');
      return `Connected to ${r.host} as ${r.account}. Load the projects, then include the ones to track.`;
    });
  };
  const load = () =>
    run(async () => {
      const r = await api.syncGitlabProjects();
      return `GitLab projects updated: ${r.accessible} accessible, ${r.added} new, ${r.lost} without access.`;
    });
  if (status.state.status === 'loading') return <Section title="GitLab connection"><Loading label="Loading the GitLab connection" rows={1} /></Section>;
  if (status.state.status === 'error') return <Section title="GitLab connection"><ErrorState message="Could not load the GitLab connection." retry={status.retry} /></Section>;
  const s = status.state.data;
  return (
    <Section title="GitLab connection">
      {!s.configured ? (
        <p className="panel-note">GitLab is not set up for this deployment. GitHub keeps working.</p>
      ) : (
        <>
          {s.connected ? (
            <p>Connected to <strong>{s.host}</strong> as <strong>{s.account}</strong>.</p>
          ) : (
            <p className="panel-note">Not connected. GitLab merge request comments are read with an access token.</p>
          )}
          {readOnly ? null : (
            <>
              {s.connected ? (
                <p><button type="button" onClick={() => void load()} disabled={busy}>{busy ? 'Working…' : 'Load GitLab projects'}</button></p>
              ) : null}
              <form className="gitlab-form" onSubmit={connect} aria-label="Connect GitLab">
                <div className="admin-field">
                  <label htmlFor="gitlab-host">GitLab address</label>
                  <input id="gitlab-host" type="url" value={host} onChange={(e) => setHost(e.target.value)} placeholder="https://gitlab.com" />
                </div>
                <div className="admin-field">
                  <label htmlFor="gitlab-token">{s.connected ? 'Replace the access token' : 'Access token'}</label>
                  <input id="gitlab-token" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder="glpat-…" />
                </div>
                <button type="submit" className="btn-primary" disabled={busy || token.trim() === ''}>{busy ? 'Checking…' : s.connected ? 'Replace token' : 'Connect GitLab'}</button>
              </form>
              <p className="panel-note">
                Create a personal, group or project access token with only the <code>read_api</code> scope (role Reporter or higher for project and group tokens). It is checked
                against GitLab, stored encrypted in AWS Systems Manager Parameter Store, and never shown again. A token with the <code>api</code> scope is refused. GitLab projects
                are refreshed every 6 hours; there are no GitLab webhooks yet.
              </p>
            </>
          )}
        </>
      )}
      {notice ? <p role={notice.ok ? 'status' : 'alert'} className={notice.ok ? 'status-ok' : 'status-error'}>{notice.text}</p> : null}
    </Section>
  );
}
function RepositoriesTable({
  api,
  state,
  retry,
  onChanged,
  readOnly,
}: {
  api: AdminApi;
  state: ReturnType<typeof useAsync<RepoSetting[]>>['state'];
  retry: () => void;
  onChanged: () => void;
  readOnly: boolean;
}) {
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [publicInput, setPublicInput] = useState('');
  const [adding, setAdding] = useState(false);
  async function toggle(repo: RepoSetting, included: boolean) {
    setOverrides((o) => ({ ...o, [repo.fullName]: included }));
    setNotice(null);
    try {
      await api.setRepoIncluded(repo.fullName, included);
      setNotice({ ok: true, text: `Saved: ${repo.fullName} is ${included ? 'included' : 'excluded'}.` });
      onChanged();
    } catch (e) {
      setOverrides((o) => {
        const { [repo.fullName]: _drop, ...rest } = o;
        return rest;
      });
      setNotice({ ok: false, text: message(e) });
    }
  }
  async function remove(repo: RepoSetting) {
    if (!window.confirm(`Remove ${repo.fullName} and all data synced from it?`)) return;
    setNotice(null);
    try {
      await api.removePublicRepo(repo.fullName);
      setNotice({ ok: true, text: `Removed ${repo.fullName}.` });
      onChanged();
    } catch (e) {
      setNotice({ ok: false, text: message(e) });
    }
  }
  async function addPublic(e: FormEvent) {
    e.preventDefault();
    setAdding(true);
    setNotice(null);
    try {
      const name = await api.addPublicRepo(publicInput.trim());
      setPublicInput('');
      setNotice({ ok: true, text: `Added public repository ${name}. Run a backfill to read its pull requests.` });
      onChanged();
    } catch (err) {
      setNotice({ ok: false, text: message(err) });
    } finally {
      setAdding(false);
    }
  }
  async function syncList() {
    setSyncing(true);
    setNotice(null);
    try {
      const r = await api.syncRepos();
      setNotice({ ok: true, text: `Repository list updated: ${r.accessible} accessible, ${r.added} new, ${r.lost} without access.` });
      onChanged();
    } catch (e) {
      setNotice({ ok: false, text: message(e) });
    } finally {
      setSyncing(false);
    }
  }
  return (
    <>
      {readOnly ? null : (
        <>
          <p>
            <button type="button" onClick={syncList} disabled={syncing}>{syncing ? 'Syncing…' : 'Sync repository list'}</button>
          </p>
          <form className="admin-field" onSubmit={(e) => void addPublic(e)}>
            <label htmlFor="public-repo">Add a public repository</label>
            <input id="public-repo" type="text" placeholder="owner/repo" value={publicInput} onChange={(e) => setPublicInput(e.target.value)} />
            <button type="submit" disabled={adding || publicInput.trim() === ''}>{adding ? 'Adding…' : 'Add public repository'}</button>
          </form>
        </>
      )}
      <p className="panel-note">Public repositories outside the GitHub App installation are read-only and refreshed on the schedule. They get no webhooks.</p>
      {notice ? <p role={notice.ok ? 'status' : 'alert'} className={notice.ok ? 'status-ok' : 'status-error'}>{notice.text}</p> : null}
      {state.status === 'loading' ? <Loading label="Loading repositories" rows={3} /> : null}
      {state.status === 'error' ? <ErrorState message="Could not load repositories." retry={retry} /> : null}
      {state.status === 'ready' && state.data.length === 0 ? <EmptyState message="No repositories yet. Connect GitHub first." /> : null}
      {state.status === 'ready' && state.data.length > 0 ? (
        <div className="table-wrap">
          <table className="threads admin-table">
            <thead>
              <tr><th>Repository</th><th>Access</th><th>Last sync</th><th>Include</th></tr>
            </thead>
            <tbody>
              {state.data.map((r) => (
                <tr key={r.fullName}>
                  <td data-label="Repository">
                    <span className="repo-pr">{r.fullName}</span>{' '}
                    {r.archived ? <span className="pill pill-muted">Archived</span> : null}{' '}
                    {r.source === 'demo' ? <span className="pill pill-muted">Demo</span> : null}
                    {r.external ? <span className="pill pill-public">Public</span> : null}
                    {r.source === 'gitlab' ? <span className="pill pill-gitlab">GitLab</span> : null}
                  </td>
                  <td data-label="Access">
                    <span className={`pill ${r.accessState === 'ok' ? 'pill-ok' : 'pill-open'}`}>{ACCESS_LABEL[r.accessState]}</span>
                  </td>
                  <td data-label="Last sync">{formatDate(r.lastSyncAt)}</td>
                  <td data-label="Include">
                    <input
                      type="checkbox"
                      aria-label={`Include ${r.fullName}`}
                      checked={overrides[r.fullName] ?? r.included}
                      // A repo without access can be left out, never added.
                      disabled={readOnly || (r.accessState !== 'ok' && !(overrides[r.fullName] ?? r.included))}
                      onChange={(e) => void toggle(r, e.target.checked)}
                    />
                    {(r.external || r.source === 'gitlab') && !readOnly ? (
                      <button type="button" className="btn-link" aria-label={`Remove ${r.fullName}`} onClick={() => void remove(r)}>Remove</button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </>
  );
}

/** Poll interval for the sync table while a backfill runs. */
export const SYNC_POLL_MS = 10_000;

/**
 * Estimated backfill progress (0-100) of one repository, or null when it cannot be estimated.
 * Pull requests are read oldest-update first, so the checkpoint date moves from the history start towards now.
 */
export function syncProgress(repo: RepoSetting, historyStart: string | null, now = Date.now()): number | null {
  if (repo.syncState === 'done') return 100;
  if (!repo.cursor) return repo.syncState === 'error' ? null : 0;
  const start = historyStart ? Date.parse(historyStart) : NaN;
  const at = Date.parse(repo.cursor);
  if (!Number.isFinite(start) || !Number.isFinite(at) || now <= start) return null;
  return Math.max(0, Math.min(99, Math.floor(((at - start) / (now - start)) * 100)));
}

function SyncProgress({ repo, historyStart }: { repo: RepoSetting; historyStart: string | null }) {
  const pct = syncProgress(repo, historyStart);
  // The checkpoint date is shown for any repository that is not done, also when no percentage can be estimated.
  const readUpTo = repo.syncState !== 'done' && repo.cursor ? <span className="panel-note"> read up to {formatCursorDate(repo.cursor)}</span> : null;
  if (pct === null) return readUpTo ? <span className="sync-progress">{readUpTo}</span> : <span className="panel-note">-</span>;
  const title = repo.cursor && pct < 100 ? `Synced up to pull requests updated on ${formatDate(repo.cursor)}` : undefined;
  return (
    <span className="sync-progress" title={title}>
      <span className="bar" role="progressbar" aria-label={`Backfill progress of ${repo.fullName}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        <span style={{ width: `${pct}%` }} />
      </span>
      <span className="sync-progress-value">{pct}%</span>
      {readUpTo}
    </span>
  );
}

function SyncPanel({ api, repos, onChanged, version, readOnly }: { api: AdminApi; repos: RepoSetting[]; onChanged: () => void; version: number; readOnly: boolean }) {
  const [busy, setBusy] = useState(false);
  const [pass, setPass] = useState(0);
  const [live, setLive] = useState<RepoSetting[] | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const runs = useAsync(() => api.listSyncRuns(), `runs:${version}`);
  const settings = useAsync(() => api.getAdminSettings(), 'sync-settings');
  const historyStart = settings.state.status === 'ready' ? settings.state.data.historyStart ?? null : null;
  const eligible = (busy && live ? live : repos).filter((r) => (r.source === 'github' || r.source === 'gitlab') && r.included && r.accessState === 'ok');
  useEffect(() => {
    if (!busy) {
      setLive(null);
      return;
    }
    let stopped = false;
    const timer = window.setInterval(() => {
      api.listRepoSettings().then((list) => { if (!stopped) setLive(list); }, () => {});
    }, SYNC_POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [busy, api]);
  async function run() {
    setBusy(true);
    setNotice(null);
    try {
      const r = await runBackfillPasses(api, eligible.map((x) => x.fullName), setPass);
      setNotice({
        ok: true,
        text: r.status === 'partial' ? `Backfill paused with ${r.remaining.length} repositories left. Run it again to continue.` : 'Backfill finished.',
      });
    } catch (e) {
      setNotice({ ok: false, text: message(e) });
    } finally {
      setBusy(false);
      setPass(0);
      onChanged();
    }
  }
  return (
    <>
      <p className="panel-note">Backfill reads the pull request comments of included repositories. Nothing is read from a repository until you include it.</p>
      {readOnly ? null : (
        <p>
          <button type="button" onClick={run} disabled={busy || eligible.length === 0}>{busy ? `Running…${pass > 0 ? ` (pass ${pass} of ${MAX_IMPORT_PASSES})` : ''}` : 'Run backfill'}</button>
        </p>
      )}
      {notice ? <p role={notice.ok ? 'status' : 'alert'} className={notice.ok ? 'status-ok' : 'status-error'}>{notice.text}</p> : null}
      {eligible.length === 0 ? <p className="panel-note">No GitHub repositories are included yet.</p> : (
        <table className="mini-table" aria-label="Sync state">
          <thead><tr><th>Repository</th><th>State</th><th>Progress</th><th>Last error</th></tr></thead>
          <tbody>
            {eligible.map((r) => (
              <tr key={r.fullName}>
                <td>{r.fullName}</td>
                <td>{r.syncState ?? 'pending'}</td>
                <td><SyncProgress repo={r} historyStart={historyStart} /></td>
                <td>{r.lastError ?? '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {eligible.length > 0 ? (
        <p className="panel-note">Progress is estimated from the update date of the last synced pull request{busy ? ' and refreshes every 10 seconds while the backfill runs' : ''}.</p>
      ) : null}
      {runs.state.status === 'ready' && runs.state.data.length > 0 ? (
        <p className="panel-note">Last run: {runs.state.data[0].type} on {runs.state.data[0].repo} at {formatDate(runs.state.data[0].startedAt)} ({runs.state.data[0].status ?? 'unknown'}){runCounts(runs.state.data[0])}.</p>
      ) : null}
    </>
  );
}

const validRegex = (p: string) => {
  try {
    new RegExp(p, 'i');
    return true;
  } catch {
    return false;
  }
};
function SettingsPanel({ api, onChanged, readOnly }: { api: AdminApi; onChanged: () => void; readOnly: boolean }) {
  const settings = useAsync(() => api.getAdminSettings(), 'settings');
  const [edits, setEdits] = useState<Record<string, Partial<Pick<ToolConfig, 'enabled' | 'botPattern'>>>>({});
  const [demo, setDemo] = useState<boolean | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  if (settings.state.status === 'loading') return <Loading label="Loading settings" rows={2} />;
  if (settings.state.status === 'error') return <ErrorState message="Could not load settings." retry={settings.retry} />;
  const loaded = settings.state.data;
  const tools = loaded.tools.map((t) => ({ ...t, ...edits[t.id] }));
  const demoMode = demo ?? loaded.demoMode;
  const edit = (id: string, patch: Partial<Pick<ToolConfig, 'enabled' | 'botPattern'>>) =>
    setEdits((e) => ({ ...e, [id]: { ...e[id], ...patch } }));
  const canSave = tools.every((t) => validRegex(t.botPattern) && t.botPattern.trim() !== '');
  async function saveTools() {
    setNotice(null);
    try {
      await api.setTools(tools);
      setNotice({ ok: true, text: 'Scanner tools saved.' });
    } catch (e) {
      setNotice({ ok: false, text: message(e) });
    }
  }
  async function toggleDemo(on: boolean) {
    setDemo(on);
    setNotice(null);
    try {
      await api.setDemoMode(on);
      setNotice({ ok: true, text: on ? 'Demo data is shown.' : 'Demo data is hidden.' });
      onChanged();
    } catch (e) {
      setDemo(null);
      setNotice({ ok: false, text: message(e) });
    }
  }
  return (
    <>
      <h4>Scanner tools</h4>
      <p className="panel-note">Enabled tools open threads from the bot logins that match their pattern (a regular expression). Parser rules are kept per tool and are not edited here.</p>
      <div className="table-wrap">
        <table className="threads admin-table" aria-label="Scanner tools">
          <thead>
            <tr><th>Enabled</th><th>Tool</th><th>Bot login pattern</th></tr>
          </thead>
          <tbody>
            {tools.map((t) => {
              const invalid = !validRegex(t.botPattern);
              return (
                <tr key={t.id}>
                  <td data-label="Enabled">
                    <input type="checkbox" role="switch" aria-label={`Enable ${t.name}`} checked={t.enabled} disabled={readOnly} onChange={(e) => edit(t.id, { enabled: e.target.checked })} />
                  </td>
                  <td data-label="Tool">
                    <ToolBadge tool={t.id} />{' '}
                    {!t.verified ? <span className="pill pill-muted">Unverified</span> : null}
                  </td>
                  <td data-label="Bot login pattern">
                    <input
                      type="text"
                      aria-label={`Bot login pattern for ${t.name}`}
                      value={t.botPattern}
                      readOnly={readOnly}
                      onChange={(e) => edit(t.id, { botPattern: e.target.value })}
                      aria-invalid={invalid}
                    />
                    {invalid ? <p role="alert" className="status-error">Enter a valid regular expression.</p> : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {readOnly ? null : (
        <p>
          <button type="button" onClick={() => void saveTools()} disabled={!canSave}>Save tools</button>
        </p>
      )}
      <label className="admin-switch">
        <input type="checkbox" role="switch" checked={demoMode} disabled={readOnly} onChange={(e) => void toggleDemo(e.target.checked)} />
        Show demo data
      </label>
      {notice ? <p role={notice.ok ? 'status' : 'alert'} className={notice.ok ? 'status-ok' : 'status-error'}>{notice.text}</p> : null}
    </>
  );
}

function AiSection({ api, readOnly }: { api: AdminApi; readOnly: boolean }) {
  const [version, setVersion] = useState(0);
  const [settingsVersion, setSettingsVersion] = useState(0);
  const settings = useAsync(() => api.getAiSettings(), `ai:${settingsVersion}`);
  const guardrail = useAsync(() => api.getGuardrail(), 'ai-guardrail');
  const source = useDataSource();
  const runs = useAsync(() => source.listInsightsRuns(), `ai-runs:${version}`);
  const [edit, setEdit] = useState<Partial<AiSettings>>({});
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [test, setTest] = useState<AiTestResult | null>(null);
  const [busy, setBusy] = useState<'save' | 'test' | 'insights' | 'classify' | null>(null);
  if (settings.state.status === 'loading') return <Loading label="Loading AI settings" rows={2} />;
  if (settings.state.status === 'error') return <ErrorState message="Could not load AI settings." retry={settings.retry} />;
  const current: AiSettings = { ...settings.state.data, ...edit };
  const validTokens = Number.isInteger(current.maxTokens) && current.maxTokens >= MIN_AI_MAX_TOKENS && current.maxTokens <= MAX_AI_MAX_TOKENS;
  async function act(kind: NonNullable<typeof busy>, fn: () => Promise<string>) {
    setBusy(kind);
    setNotice(null);
    if (kind === 'test') setTest(null);
    try {
      setNotice({ ok: true, text: await fn() });
    } catch (e) {
      setNotice({ ok: false, text: message(e) });
    } finally {
      setBusy(null);
      setVersion((v) => v + 1);
    }
  }
  const save = () =>
    act('save', async () => {
      await api.setAiSettings({ ...current, maxTokens: clampMaxTokens(current.maxTokens) });
      setEdit({});
      setSettingsVersion((v) => v + 1);
      return 'AI settings saved.';
    });
  const testModel = () =>
    act('test', async () => {
      setTest(await api.testModel(current.modelId));
      return 'The model answered.';
    });
  const generate = () =>
    act('insights', async () => {
      const r = await api.generateInsights({});
      return r.status === 'partial' ? 'Analysis finished with partial results.' : 'Analysis finished.';
    });
  const classify = () =>
    act('classify', async () => {
      const r = await api.classifyReplies();
      return r.status === 'partial' ? `Classified ${r.classified} threads, ${r.remaining} left. Run it again to continue.` : `Classified ${r.classified} threads.`;
    });
  const working = busy !== null;
  return (
    <>
      {guardrail.state.status === 'ready' && guardrail.state.data ? (
        <p className="panel-note" data-testid="guardrail-info">
          {guardrail.state.data.configured
            ? `Guardrail: ${guardrail.state.data.id}, version ${guardrail.state.data.version} (Classic tier). Every model call must pass it.`
            : 'No guardrail configured: AI is disabled.'}
        </p>
      ) : null}
      <p className="panel-note">The model reads masked reply text to classify replies and to write the Insights report. Viewers see the results; only admins run it.</p>
      <div className="admin-field">
        <label htmlFor="ai-model">Model</label>
        <select id="ai-model" value={current.modelId} disabled={readOnly} onChange={(e) => setEdit((s) => ({ ...s, modelId: e.target.value }))}>
          {AI_MODELS.map((m) => <option key={m.id} value={m.id}>{m.label} ({m.vendor})</option>)}
        </select>
      </div>
      <div className="admin-field">
        <label htmlFor="ai-tokens">Max output tokens</label>
        <input
          id="ai-tokens"
          type="number"
          min={MIN_AI_MAX_TOKENS}
          max={MAX_AI_MAX_TOKENS}
          value={Number.isFinite(current.maxTokens) ? current.maxTokens : ''}
          disabled={readOnly}
          aria-invalid={!validTokens}
          onChange={(e) => setEdit((s) => ({ ...s, maxTokens: e.target.value === '' ? NaN : Number(e.target.value) }))}
        />
        {!validTokens ? <p role="alert" className="status-error">Enter a whole number from {MIN_AI_MAX_TOKENS} to {MAX_AI_MAX_TOKENS}.</p> : null}
      </div>
      <label className="admin-switch">
        <input type="checkbox" role="switch" checked={current.scheduleEnabled} disabled={readOnly} onChange={(e) => setEdit((s) => ({ ...s, scheduleEnabled: e.target.checked }))} />
        Weekly scheduled analysis
      </label>
      <p className="panel-note">The schedule also needs the SAM stack deployed with its analysis schedule. Without it this switch has no effect.</p>
      {readOnly ? null : (
      <p className="admin-actions">
        <button type="button" className="btn-primary" onClick={() => void save()} disabled={working || !validTokens}>{busy === 'save' ? 'Saving…' : 'Save AI settings'}</button>{' '}
        <button type="button" onClick={() => void testModel()} disabled={working}>{busy === 'test' ? 'Testing…' : 'Test model'}</button>{' '}
        <button type="button" onClick={() => void generate()} disabled={working}>{busy === 'insights' ? 'Generating analysis…' : 'Generate analysis'}</button>{' '}
        <button type="button" onClick={() => void classify()} disabled={working}>{busy === 'classify' ? 'Classifying replies…' : 'Classify replies'}</button>
      </p>
      )}
      {busy === 'insights' || busy === 'classify' ? <p role="status">This can take a minute. Keep this page open.</p> : null}
      {notice ? <p role={notice.ok ? 'status' : 'alert'} className={notice.ok ? 'status-ok' : 'status-error'}>{notice.text}</p> : null}
      {test ? (
        <p role="status" className="status-ok">
          Model {test.modelId}: {test.latencyMs} ms, {test.inputTokens} tokens in, {test.outputTokens} tokens out.
        </p>
      ) : null}
      {source.mode === 'demo' ? <p className="panel-note">Demo mode: results are sample data and no model is called.</p> : null}
      {runs.state.status === 'ready' && runs.state.data.length > 0 ? <AiRunList runs={runs.state.data} /> : null}
    </>
  );
}
function CostSection({ api, readOnly }: { api: AdminApi; readOnly: boolean }) {
  const source = useDataSource();
  const [version, setVersion] = useState(0);
  const config = useAsync(() => source.getAppConfig(), `cost:${version}`);
  const [draft, setDraft] = useState<CostSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  if (config.state.status === 'loading') return <Loading label="Loading cost assumptions" rows={1} />;
  if (config.state.status === 'error') return <ErrorState message="Could not load the cost assumptions." retry={config.retry} />;
  const value = draft ?? config.state.data.cost ?? DEFAULT_COST;
  const minutesOk = Number.isInteger(value.minutesPerFalsePositive) && value.minutesPerFalsePositive >= COST_MINUTES.min && value.minutesPerFalsePositive <= COST_MINUTES.max;
  const rateOk = Number.isFinite(value.hourlyRate) && value.hourlyRate >= COST_RATE.min && value.hourlyRate <= COST_RATE.max;
  async function save() {
    setBusy(true);
    setNotice(null);
    try {
      await api.setCostSettings(value);
      setDraft(null);
      setNotice({ ok: true, text: 'Cost assumptions saved. Insights, dashboards and the report use them from now on.' });
      setVersion((v) => v + 1);
    } catch (e) {
      setNotice({ ok: false, text: message(e) });
    } finally {
      setBusy(false);
    }
  }
  const set = (patch: Partial<CostSettings>) => setDraft({ ...value, ...patch });
  return (
    <>
      <p className="panel-note">
        GitHub does not record how long a developer spends on a finding, so the cost of false positives is an estimate: findings whose reply is labelled false positive × the minutes below × the hourly cost.
      </p>
      <div className="cost-fields">
        <div className="admin-field">
          <label htmlFor="cost-minutes">Minutes per false positive</label>
          <input id="cost-minutes" type="number" min={COST_MINUTES.min} max={COST_MINUTES.max} value={Number.isFinite(value.minutesPerFalsePositive) ? value.minutesPerFalsePositive : ''} disabled={readOnly} aria-invalid={!minutesOk} onChange={(e) => set({ minutesPerFalsePositive: e.target.value === '' ? NaN : Number(e.target.value) })} />
          {!minutesOk ? <p role="alert" className="status-error">Enter a whole number from {COST_MINUTES.min} to {COST_MINUTES.max}.</p> : null}
        </div>
        <div className="admin-field">
          <label htmlFor="cost-rate">Cost of a developer hour</label>
          <input id="cost-rate" type="number" min={COST_RATE.min} max={COST_RATE.max} step="0.01" value={Number.isFinite(value.hourlyRate) ? value.hourlyRate : ''} disabled={readOnly} aria-invalid={!rateOk} onChange={(e) => set({ hourlyRate: e.target.value === '' ? NaN : Number(e.target.value) })} />
          {!rateOk ? <p role="alert" className="status-error">Enter an amount from {COST_RATE.min} to {COST_RATE.max}.</p> : null}
        </div>
        <div className="admin-field">
          <label htmlFor="cost-currency">Currency</label>
          <select id="cost-currency" value={value.currency} disabled={readOnly} onChange={(e) => set({ currency: e.target.value })}>
            {COST_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
      </div>
      {readOnly ? null : (
        <p>
          <button type="button" className="btn-primary" onClick={() => void save()} disabled={busy || !draft || !minutesOk || !rateOk}>{busy ? 'Saving…' : 'Save cost assumptions'}</button>
        </p>
      )}
      {notice ? <p role={notice.ok ? 'status' : 'alert'} className={notice.ok ? 'status-ok' : 'status-error'}>{notice.text}</p> : null}
    </>
  );
}
function AssistantGlobalLimit({ api, readOnly }: { api: AdminApi; readOnly: boolean }) {
  const [version, setVersion] = useState(0);
  const limit = useAsync(() => api.getChatGlobalLimit(), `chat-global-limit:${version}`);
  const [edit, setEdit] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  if (limit.state.status === 'loading') return <Loading label="Loading assistant ceiling" rows={1} />;
  if (limit.state.status === 'error') return <ErrorState message="Could not load the assistant ceiling." retry={limit.retry} />;
  const value = edit ?? limit.state.data;
  const valid = Number.isInteger(value) && value >= MIN_CHAT_GLOBAL_DAILY_LIMIT && value <= MAX_CHAT_GLOBAL_DAILY_LIMIT;
  async function save() {
    setBusy(true);
    setNotice(null);
    try {
      await api.setChatGlobalLimit(value);
      setEdit(null);
      setNotice({ ok: true, text: 'Assistant daily ceiling saved.' });
      setVersion((v) => v + 1);
    } catch (e) {
      setNotice({ ok: false, text: message(e) });
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <p className="panel-note">Spend ceiling for all users together per UTC day. When it is reached, nobody can ask until 00:00 UTC. Answers that failed after the model ran still count.</p>
      <div className="admin-field">
        <label htmlFor="chat-global-limit">Messages for all users per day</label>
        <input
          id="chat-global-limit"
          type="number"
          min={MIN_CHAT_GLOBAL_DAILY_LIMIT}
          max={MAX_CHAT_GLOBAL_DAILY_LIMIT}
          value={Number.isFinite(value) ? value : ''}
          disabled={readOnly}
          aria-invalid={!valid}
          onChange={(e) => setEdit(e.target.value === '' ? NaN : Number(e.target.value))}
        />
        {!valid ? <p role="alert" className="status-error">Enter a whole number from {MIN_CHAT_GLOBAL_DAILY_LIMIT} to {MAX_CHAT_GLOBAL_DAILY_LIMIT}.</p> : null}
      </div>
      {readOnly ? null : (
        <p className="admin-actions">
          <button type="button" className="btn-primary" onClick={() => void save()} disabled={busy || !valid}>{busy ? 'Saving…' : 'Save daily ceiling'}</button>
        </p>
      )}
      {notice ? <p role={notice.ok ? 'status' : 'alert'} className={notice.ok ? 'status-ok' : 'status-error'}>{notice.text}</p> : null}
    </>
  );
}
function AssistantSection({ api, readOnly }: { api: AdminApi; readOnly: boolean }) {
  const [version, setVersion] = useState(0);
  const limit = useAsync(() => api.getChatLimit(), `chat-limit:${version}`);
  const usage = useAsync(() => api.getChatUsage(), `chat-usage:${version}`);
  const [edit, setEdit] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  if (limit.state.status === 'loading') return <Loading label="Loading assistant settings" rows={1} />;
  if (limit.state.status === 'error') return <ErrorState message="Could not load the assistant settings." retry={limit.retry} />;
  const value = edit ?? limit.state.data;
  const valid = Number.isInteger(value) && value >= MIN_CHAT_DAILY_LIMIT && value <= MAX_CHAT_DAILY_LIMIT;
  async function save() {
    setBusy(true);
    setNotice(null);
    try {
      await api.setChatLimit(value);
      setEdit(null);
      setNotice({ ok: true, text: 'Assistant limit saved.' });
      setVersion((v) => v + 1);
    } catch (e) {
      setNotice({ ok: false, text: message(e) });
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <p className="panel-note">Every signed-in user can chat with the assistant. The limit counts questions per user per UTC day; an answer that failed before the model ran does not count.</p>
      <div className="admin-field">
        <label htmlFor="chat-limit">Messages per user per day</label>
        <input
          id="chat-limit"
          type="number"
          min={MIN_CHAT_DAILY_LIMIT}
          max={MAX_CHAT_DAILY_LIMIT}
          value={Number.isFinite(value) ? value : ''}
          disabled={readOnly}
          aria-invalid={!valid}
          onChange={(e) => setEdit(e.target.value === '' ? NaN : Number(e.target.value))}
        />
        {!valid ? <p role="alert" className="status-error">Enter a whole number from {MIN_CHAT_DAILY_LIMIT} to {MAX_CHAT_DAILY_LIMIT}.</p> : null}
      </div>
      {readOnly ? null : (
        <p className="admin-actions">
          <button type="button" className="btn-primary" onClick={() => void save()} disabled={busy || !valid}>{busy ? 'Saving…' : 'Save assistant limit'}</button>
        </p>
      )}
      {notice ? <p role={notice.ok ? 'status' : 'alert'} className={notice.ok ? 'status-ok' : 'status-error'}>{notice.text}</p> : null}
      <AssistantGlobalLimit api={api} readOnly={readOnly} />
      {usage.state.status === 'ready' ? (
        <p className="panel-note" data-testid="chat-admin-usage">
          Today: {usage.state.data.messagesToday} messages from {usage.state.data.usersToday} users. Last 30 days: {usage.state.data.inputTokens30d} tokens in, {usage.state.data.outputTokens30d} tokens out.
        </p>
      ) : usage.state.status === 'error' ? (
        <p className="panel-note">Usage is not available right now.</p>
      ) : null}
    </>
  );
}
