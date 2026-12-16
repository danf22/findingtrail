// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../test/setup';
import type { InsightsRun } from '@findingtrail/domain';
import type { AdminApi, GithubStatus, RepoSetting } from '../data/types';
import { MAX_CLASSIFY_PASSES } from './AddReposWizard';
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
  it('does not count replies that recent classify runs refused or skipped, from the union of the runs', () => {
    const last = { ...aiRun('classify'), createdAt: '2026-01-02T00:00:00Z', stats: { blocked: [{ thread: 't-refused', policies: ['prompt_attack'] }] } };
    const older = { ...aiRun('classify'), createdAt: '2026-01-01T00:00:00Z', stats: { blocked: [{ thread: 't-old' }], skippedIds: ['t-big'] } };
    expect(pendingReplies(['t-refused', 't-old', 't-big', 't-new'], [older, last])).toBe(1);
    // Only the last five runs count.
    const ancient = Array.from({ length: 5 }, (_, i) => ({ ...aiRun('classify'), id: `n${i}`, createdAt: `2026-02-0${i + 1}T00:00:00Z`, stats: {} }));
    expect(pendingReplies(['t-old'], [older, ...ancient])).toBe(1);
  });
  it('shows a checking state, not done, while the pending count is loading', () => {
    const repos = [repo({ syncState: 'done' })];
    const steps = setupSteps({ status: connected, repos, runs: [aiRun('classify'), aiRun('insights')], unclassified: null });
    expect(doneIds(steps)).toEqual(['connect', 'repos', 'backfill']);
    expect(steps.find((x) => x.id === 'classify')!.detail).toMatch(/Checking/);
    expect(steps.find((x) => x.id === 'insights')!.detail).toMatch(/Waiting/);
  });
  it('does not mark the analysis stale after a partial classify pass', () => {
    const repos = [repo({ syncState: 'done' })];
    const insights = { ...aiRun('insights'), createdAt: '2026-01-02T00:00:00Z' };
    const partial = { ...aiRun('classify', 'partial'), createdAt: '2026-01-03T00:00:00Z', stats: { remaining: 40 } };
    const first = { ...aiRun('classify'), createdAt: '2026-01-01T00:00:00Z', stats: { remaining: 0 } };
    const steps = setupSteps({ status: connected, repos, runs: [first, insights, partial], unclassified: 0 });
    expect(doneIds(steps)).toContain('insights');
    const finished = { ...partial, stats: { remaining: 0 } };
    expect(doneIds(setupSteps({ status: connected, repos, runs: [first, insights, finished], unclassified: 0 }))).not.toContain('insights');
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
    classifyReplies: vi.fn(async () => ({ status: 'ok' as const, classified: 4, remaining: 0, skipped: 0, blocked: 0 })),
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
  describe('classify step', () => {
    const synced = [repo({ syncState: 'done' })];
    const pendingRuns = [aiRun('classify')];
    const reply = (over: Record<string, unknown>) => ({ status: 'partial' as const, classified: 0, remaining: 0, skipped: 0, blocked: 0, ...over });
    const clickClassify = async () => {
      const guide = await readyGuide();
      const button = await within(guide).findByRole('button', { name: 'Classify replies' });
      await waitFor(() => expect(button).toBeEnabled());
      await userEvent.click(button);
      return guide;
    };
    const renderPending = (api: AdminApi, onChanged = vi.fn()) =>
      render(<SetupGuide api={api} repos={synced} listRuns={async () => pendingRuns} listUnclassified={async () => ['t1', 't2']} version={0} onChanged={onChanged} readOnly={false} />);

    it('never shows "Setup complete" before a slow pending count resolves', async () => {
      let resolve: (ids: string[]) => void = () => undefined;
      const slow = new Promise<string[]>((r) => { resolve = r; });
      render(<SetupGuide api={fakeApi(connected)} repos={synced} listRuns={async () => [aiRun('classify'), aiRun('insights')]} listUnclassified={() => slow} version={0} onChanged={vi.fn()} readOnly={false} />);
      const guide = await readyGuide();
      expect(within(guide).queryByText('Setup complete')).not.toBeInTheDocument();
      expect(within(guide).getByText(/Checking which replies/)).toBeInTheDocument();
      resolve([]);
      expect(await within(guide).findByText('Setup complete')).toBeInTheDocument();
    });
    it('stays mounted while the parent reloads the repository list', async () => {
      const props = { api: fakeApi(connected), listRuns: async () => pendingRuns, listUnclassified: async () => ['t1'], onChanged: vi.fn(), readOnly: false };
      const { rerender } = render(<SetupGuide {...props} repos={synced} version={0} />);
      await readyGuide();
      await screen.findByRole('button', { name: 'Classify replies' });
      rerender(<SetupGuide {...props} repos={null} version={1} />);
      expect(screen.queryByText(/Loading the setup steps/)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Classify replies' })).toBeInTheDocument();
    });
    it('loops passes until the run is complete and keeps the result message', async () => {
      const classifyReplies = vi
        .fn()
        .mockResolvedValueOnce(reply({ classified: 150, remaining: 208, skipped: 2 }))
        .mockResolvedValueOnce(reply({ classified: 150, remaining: 58, skipped: 2 }))
        .mockResolvedValueOnce(reply({ status: 'ok', classified: 58, remaining: 0, skipped: 2 }));
      renderPending(fakeApi(connected, { classifyReplies }));
      const guide = await clickClassify();
      expect(await within(guide).findByText('Classified 358 replies; 0 left; 2 skipped on purpose.')).toBeInTheDocument();
      expect(classifyReplies).toHaveBeenCalledTimes(3);
    });
    it('keeps the message after the data reloads', async () => {
      const classifyReplies = vi.fn(async () => reply({ status: 'ok', classified: 4, skipped: 1 }));
      const props = { api: fakeApi(connected, { classifyReplies }), listRuns: async () => pendingRuns, listUnclassified: async () => ['t1'], onChanged: vi.fn(), readOnly: false };
      const { rerender } = render(<SetupGuide {...props} repos={synced} version={0} />);
      await clickClassify();
      expect(await screen.findByText('Classified 4 replies; 0 left; 1 skipped on purpose.')).toBeInTheDocument();
      rerender(<SetupGuide {...props} repos={null} version={1} />);
      rerender(<SetupGuide {...props} repos={synced} version={1} />);
      expect(screen.getByText('Classified 4 replies; 0 left; 1 skipped on purpose.')).toBeInTheDocument();
    });
    it('stops when a pass makes no progress and offers to continue', async () => {
      const classifyReplies = vi
        .fn()
        .mockResolvedValueOnce(reply({ classified: 5, remaining: 9 }))
        .mockResolvedValueOnce(reply({ classified: 0, remaining: 9, skipped: 9 }));
      renderPending(fakeApi(connected, { classifyReplies }));
      const guide = await clickClassify();
      expect(await within(guide).findByText(/Classified 5 replies; 9 left; 9 skipped on purpose\. Press Classify replies again/)).toBeInTheDocument();
      expect(classifyReplies).toHaveBeenCalledTimes(2);
    });
    it('caps the passes', async () => {
      const classifyReplies = vi.fn(async () => reply({ classified: 1, remaining: 50 }));
      renderPending(fakeApi(connected, { classifyReplies }));
      await clickClassify();
      await waitFor(() => expect(classifyReplies).toHaveBeenCalledTimes(MAX_CLASSIFY_PASSES));
      expect(await screen.findByText(`Classified ${MAX_CLASSIFY_PASSES} replies; 50 left; 0 skipped on purpose. Press Classify replies again to continue.`)).toBeInTheDocument();
    });
  });
});
