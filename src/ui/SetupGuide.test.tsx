// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../test/setup';
import type { InsightsRun } from '@findingtrail/domain';
import type { AdminApi, GithubStatus, RepoSetting } from '../data/types';
import { pendingReplies, SetupGuide, setupSteps } from './SetupGuide';

const repo = (over: Partial<RepoSetting> = {}): RepoSetting => ({
  fullName: 'acme/api', source: 'github', external: false, archived: false, included: true, accessState: 'ok',
  lastSyncAt: null, syncState: null, lastError: null, cursor: null, ...over,
});
const connected: GithubStatus = { configured: true, connected: true, installations: [{ installationId: 1, account: 'acme', repositorySelection: 'all', suspended: false }] };
const notConnected: GithubStatus = { configured: true, connected: false, installations: [] };
const aiRun = (kind: InsightsRun['kind'], status: InsightsRun['status'] = 'succeeded'): InsightsRun => ({
  id: kind, kind, trigger: 'manual', modelId: 'm', status, createdAt: kind === 'insights' ? '2026-01-01T01:00:00Z' : '2026-01-01T00:00:00Z', finishedAt: null,
  inputTokens: null, outputTokens: null, latencyMs: null, errorCode: null, filters: {}, report: null, stats: {},
});
const doneIds = (s: ReturnType<typeof setupSteps>) => s.filter((x) => x.done).map((x) => x.id);

describe('setupSteps', () => {
  it('starts with nothing done', () => {
    expect(doneIds(setupSteps({ status: notConnected, repos: [], runs: [] }))).toEqual([]);
  });
  it('counts only included, accessible GitHub repos, and needs all of them imported', () => {
    const repos = [repo({ syncState: 'done' }), repo({ fullName: 'acme/web', syncState: 'error' }), repo({ fullName: 'demo/x', source: 'demo' }), repo({ fullName: 'gone/x', accessState: 'not_public' })];
    const steps = setupSteps({ status: connected, repos, runs: [] });
    expect(doneIds(steps)).toEqual(['connect', 'repos']);
    expect(steps.find((s) => s.id === 'backfill')!.detail).toMatch(/1 of 2 repositories imported, 1 with errors/);
  });
  it('reopens Classify replies when new replies are unclassified, and asks for a new analysis after it', () => {
    const repos = [repo({ syncState: 'done' })];
    const classify = { ...aiRun('classify'), createdAt: '2026-01-02T00:00:00Z' };
    const oldInsights = { ...aiRun('insights'), createdAt: '2026-01-01T00:00:00Z' };
    const pending = setupSteps({ status: connected, repos, runs: [classify, oldInsights], unclassified: 59 });
    expect(doneIds(pending)).toEqual(['connect', 'repos', 'backfill']);
    expect(pending.find((s) => s.id === 'classify')!.detail).toMatch(/59 replies from new pull requests or repositories are not classified yet/);
    const stale = setupSteps({ status: connected, repos, runs: [classify, oldInsights], unclassified: 0 });
    expect(doneIds(stale)).toEqual(['connect', 'repos', 'backfill', 'classify']);
    expect(stale.find((s) => s.id === 'insights')!.detail).toMatch(/generate a new one/);
  });
  it('does not count replies the guardrail refused in the last classify run', () => {
    const last = { ...aiRun('classify'), createdAt: '2026-01-02T00:00:00Z', stats: { blocked: [{ thread: 't-refused', policies: ['prompt_attack'] }] } };
    const older = { ...aiRun('classify'), createdAt: '2026-01-01T00:00:00Z', stats: { blocked: [{ thread: 't-old' }] } };
    expect(pendingReplies(['t-refused', 't-old', 't-new'], [older, last])).toBe(2);
  });
  it('marks the AI steps done after a successful or partial run, not a failed one', () => {
    const repos = [repo({ syncState: 'done' })];
    expect(doneIds(setupSteps({ status: connected, repos, runs: [aiRun('classify', 'failed'), aiRun('test')] }))).toEqual(['connect', 'repos', 'backfill']);
    expect(doneIds(setupSteps({ status: connected, repos, runs: [aiRun('classify', 'partial'), aiRun('insights')] }))).toHaveLength(5);
  });
});

function fakeApi(status: GithubStatus, over: Partial<AdminApi> = {}): AdminApi {
  return {
    getGithubStatus: vi.fn(async () => status),
    startGithubConnect: vi.fn(async () => 'https://github.com/apps/x/installations/new'),
    syncRepos: vi.fn(async () => ({ accessible: 3, added: 2, lost: 0 })),
    addPublicRepo: vi.fn(async (r: string) => r),
    startBackfill: vi.fn(async () => ({ status: 'partial' as const, remaining: ['acme/api'] })),
    classifyReplies: vi.fn(async () => ({ status: 'ok' as const, classified: 4, remaining: 0 })),
    generateInsights: vi.fn(async () => ({ status: 'succeeded' as const })),
    ...over,
  } as unknown as AdminApi;
}
const renderGuide = (api: AdminApi, repos: RepoSetting[], runs: InsightsRun[] = [], readOnly = false, onChanged = vi.fn()) =>
  render(<SetupGuide api={api} repos={repos} listRuns={async () => runs} version={0} onChanged={onChanged} readOnly={readOnly} />);
afterEach(() => cleanup());
/** The guide once its steps are loaded (it shows a loading state first). */
async function readyGuide() {
  const guide = await screen.findByRole('region', { name: 'Setup guide' });
  await waitFor(() => expect(within(guide).queryByText(/Loading the setup steps/)).not.toBeInTheDocument());
  return guide;
}

describe('SetupGuide', () => {
  it('shows the next step with its action, and progress', async () => {
    renderGuide(fakeApi(notConnected), []);
    const guide = await readyGuide();
    expect(within(guide).getByText(/Step 1 of 5/)).toBeInTheDocument();
    expect(within(guide).getByRole('progressbar', { name: 'Setup progress' })).toHaveAttribute('aria-valuenow', '0');
    expect(within(guide).getByRole('button', { name: 'Connect GitHub' })).toBeInTheDocument();
    // Later steps show what they do but no action yet.
    expect(within(guide).queryByRole('button', { name: 'Import history' })).not.toBeInTheDocument();
  });
  it('step 2 loads the repository list and adds a public repository by URL', async () => {
    const onChanged = vi.fn();
    const api = fakeApi(connected);
    renderGuide(api, [], [], false, onChanged);
    const guide = await readyGuide();
    await userEvent.click(within(guide).getByRole('button', { name: 'Load my repositories' }));
    expect(await within(guide).findByText(/3 accessible, 2 new/)).toBeInTheDocument();
    await userEvent.type(within(guide).getByLabelText('Or add a public repository'), 'https://github.com/encoredev/encore');
    await userEvent.click(within(guide).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(api.addPublicRepo).toHaveBeenCalledWith('https://github.com/encoredev/encore'));
    expect(await within(guide).findByText('Added https://github.com/encoredev/encore.')).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledTimes(2);
  });
  it('step 3 imports history and says how to continue a paused import', async () => {
    const api = fakeApi(connected);
    renderGuide(api, [repo()]);
    const guide = await readyGuide();
    await userEvent.click(within(guide).getByRole('button', { name: 'Import history' }));
    expect(api.startBackfill).toHaveBeenCalledWith(['acme/api']);
    expect(await within(guide).findByText(/Paused with 1 repository left/)).toBeInTheDocument();
  });
  it('shows errors from an action', async () => {
    renderGuide(fakeApi(connected, { classifyReplies: vi.fn(async () => { throw new Error('Model access denied.'); }) }), [repo({ syncState: 'done' })]);
    const guide = await readyGuide();
    await userEvent.click(within(guide).getByRole('button', { name: 'Classify replies' }));
    expect(await within(guide).findByRole('alert')).toHaveTextContent('Model access denied.');
  });
  it('collapses to "Setup complete" when every step is done', async () => {
    renderGuide(fakeApi(connected), [repo({ syncState: 'done' })], [aiRun('classify'), aiRun('insights')]);
    const guide = await readyGuide();
    expect(within(guide).getByText('Setup complete')).toBeInTheDocument();
    expect(guide.querySelector('details')).not.toHaveAttribute('open');
  });
  it('offers "Add more repositories" once setup is complete', async () => {
    const onAddRepos = vi.fn();
    render(<SetupGuide api={fakeApi(connected)} repos={[repo({ syncState: 'done' })]} listRuns={async () => [aiRun('classify'), aiRun('insights')]} version={0} onChanged={vi.fn()} readOnly={false} onAddRepos={onAddRepos} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Add more repositories' }));
    expect(onAddRepos).toHaveBeenCalled();
  });
  it('shows a loading state, then an error with retry, instead of disappearing', async () => {
    let fail = true;
    const api = fakeApi(connected, { getGithubStatus: vi.fn(async () => { if (fail) throw new Error('x'); return connected; }) });
    renderGuide(api, []);
    const guide = screen.getByRole('region', { name: 'Setup guide' });
    expect(await within(guide).findByText('Could not load the setup steps.')).toBeInTheDocument();
    fail = false;
    await userEvent.click(within(guide).getByRole('button', { name: 'Try again' }));
    expect(await within(guide).findByText(/Step 2 of 5/)).toBeInTheDocument();
  });
  it('still shows the steps when counting unclassified replies fails', async () => {
    render(<SetupGuide api={fakeApi(connected)} repos={[]} listRuns={async () => []} listUnclassified={async () => { throw new Error('slow'); }} version={0} onChanged={vi.fn()} readOnly={false} />);
    expect(await screen.findByText(/Step 2 of 5/)).toBeInTheDocument();
  });
  it('shows progress without actions to read-only admins', async () => {
    renderGuide(fakeApi(notConnected), [], [], true);
    const guide = await readyGuide();
    expect(within(guide).getByText(/An admin completes these steps/)).toBeInTheDocument();
    expect(within(guide).queryByRole('button')).not.toBeInTheDocument();
  });
});
