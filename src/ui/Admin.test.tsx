// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../test/setup';
import { DEFAULT_TOOLS } from '@findingtrail/domain';
import { DataProvider } from '../data/DataProvider';
import type { AdminApi, DataSource, RepoSetting } from '../data/types';
import { Admin } from './Admin';
import { AppShell } from './AppShell';
import { parseHash } from './router';
import { demoRows, sourceFromRows } from './testUtils';

const repo = (over: Partial<RepoSetting> = {}): RepoSetting => ({
  fullName: 'acme/api',
  source: 'github',
  external: false,
  archived: false,
  included: false,
  accessState: 'ok',
  lastSyncAt: null,
  syncState: null,
  lastError: null,
  cursor: null,
  ...over,
});

function fakeAdmin(repos: RepoSetting[], over: Partial<AdminApi> = {}) {
  const state = repos.map((r) => ({ ...r }));
  const api: AdminApi = {
    listRepoSettings: vi.fn(async () => state.map((r) => ({ ...r }))),
    setRepoIncluded: vi.fn(async (name: string, included: boolean) => {
      const r = state.find((x) => x.fullName === name);
      if (r) r.included = included;
    }),
    getGithubStatus: vi.fn(async () => ({ configured: true, connected: false, installations: [] })),
    startGithubConnect: vi.fn(async () => 'https://github.com/apps/x/installations/new?state=s'),
    completeGithubConnect: vi.fn(async () => ({ account: 'acme', repositories: 7 })),
    addPublicRepo: vi.fn(async (r: string) => r),
    removePublicRepo: vi.fn(async () => {}),
    syncRepos: vi.fn(async () => ({ accessible: 2, added: 1, lost: 0 })),
    startBackfill: vi.fn(async () => ({ status: 'ok' as const, remaining: [] })),
    applyRoles: vi.fn(async () => ({ status: 'ok' as const, checked: 0, changed: 0, removed: 0, next: null })),
    getAdminSettings: vi.fn(async () => ({ tools: DEFAULT_TOOLS.map((t) => ({ ...t })), demoMode: true })),
    setTools: vi.fn(async () => {}),
    setGitlabScannerAccounts: vi.fn(async () => {}),
    setNonDeveloperAccounts: vi.fn(async () => {}),
    setDemoMode: vi.fn(async () => {}),
    listSyncRuns: vi.fn(async () => []),
    getAiSettings: vi.fn(async () => ({ modelId: 'us.amazon.ergo-1.0', maxTokens: 8192, scheduleEnabled: false })),
    setAiSettings: vi.fn(async () => {}),
    testModel: vi.fn(async (modelId?: string) => ({ modelId: modelId ?? 'us.amazon.ergo-1.0', latencyMs: 420, inputTokens: 12, outputTokens: 3 })),
    generateInsights: vi.fn(async () => ({ status: 'succeeded' as const })),
    classifyReplies: vi.fn(async () => ({ status: 'ok' as const, classified: 4, remaining: 0, skipped: 0, blocked: 0 })),
    correctClassification: vi.fn(async () => {}),
    getChatLimit: vi.fn(async () => 30),
    setChatLimit: vi.fn(async () => {}),
    getChatGlobalLimit: vi.fn(async () => 1000),
    setChatGlobalLimit: vi.fn(async () => {}),
    getChatUsage: vi.fn(async () => ({ messagesToday: 12, usersToday: 3, inputTokens30d: 5000, outputTokens30d: 900 })),
    getGuardrail: vi.fn(async () => ({ configured: true, id: 'gr-abc123', version: '2', tier: 'CLASSIC' })),
    setCostSettings: vi.fn(async () => {}),
    getGitlabStatus: vi.fn(async () => ({ configured: true, connected: false, host: null, account: null })),
    connectGitlab: vi.fn(async (host: string) => ({ host: host || 'https://gitlab.com', account: 'reader' })),
    syncGitlabProjects: vi.fn(async () => ({ accessible: 3, added: 2, lost: 0 })),
    addGitlabProject: vi.fn(async (p: string) => `gitlab.com/${p}`),
    getSlackStatus: vi.fn(async () => ({ available: true, connected: false, last4: null, connectedAt: null })),
    connectSlack: vi.fn(async () => ({ available: true, connected: true, last4: 'wxyz', connectedAt: '2026-01-22T00:00:00Z' })),
    testSlack: vi.fn(async () => {}),
    disconnectSlack: vi.fn(async () => {}),
    getSlackSettings: vi.fn(async () => ({ enabled: false, newFinding: true, minSeverity: 'high' as const, mergedOpen: true, noReply: true, noReplyHours: 48 })),
    setSlackSettings: vi.fn(async () => {}),
    ...over,
  };
  return api;
}

function renderAdmin(api: AdminApi, role: 'admin' | 'auditor' | 'viewer' | undefined = 'admin') {
  const source: DataSource = sourceFromRows(demoRows, { admin: api });
  return render(
    <DataProvider source={source}>
      <Admin role={role} />
    </DataProvider>,
  );
}

beforeEach(() => window.history.replaceState(null, '', '/#/admin'));
afterEach(() => cleanup());

describe('Admin access', () => {
  it('shows "Admins only" to viewers and makes no calls', () => {
    const api = fakeAdmin([repo()]);
    renderAdmin(api, 'viewer');
    expect(screen.getByRole('alert')).toHaveTextContent('Admins only');
    for (const fn of Object.values(api)) expect(fn).not.toHaveBeenCalled();
  });
  it('shows the Admin nav link only to admins', () => {
    const shell = (role: 'admin' | 'auditor' | 'viewer' | undefined) => (
      <DataProvider source={sourceFromRows(demoRows)}>
        <AppShell active="list" role={role}>x</AppShell>
      </DataProvider>
    );
    const { rerender } = render(shell('viewer'));
    expect(screen.queryByRole('link', { name: 'Admin' })).toBeNull();
    rerender(shell('admin'));
    expect(screen.getByRole('link', { name: 'Admin' })).toHaveAttribute('href', '#/admin');
    rerender(shell('auditor'));
    expect(screen.getByRole('link', { name: 'Admin' })).toHaveAttribute('href', '#/admin');
    expect(screen.getByText('Read-only admin')).toBeInTheDocument();
  });
  it('routes #/admin', () => {
    expect(parseHash('#/admin')).toEqual({ name: 'admin' });
  });
});

describe('Admin repositories', () => {
  it('toggles include and shows the saved state', async () => {
    const api = fakeAdmin([repo()]);
    renderAdmin(api);
    const box = await screen.findByRole('checkbox', { name: 'Include acme/api' });
    expect(box).not.toBeChecked();
    await userEvent.click(box);
    expect(api.setRepoIncluded).toHaveBeenCalledWith('acme/api', true);
    expect(await screen.findByText('Saved: acme/api is included.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Include acme/api' })).toBeChecked());
  });
  it('rolls back and shows an error when saving fails', async () => {
    const api = fakeAdmin([repo()], { setRepoIncluded: vi.fn(async () => { throw new Error('Could not save the change.'); }) });
    renderAdmin(api);
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Include acme/api' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save the change.');
    expect(screen.getByRole('checkbox', { name: 'Include acme/api' })).not.toBeChecked();
  });
  it('opens the guided Add repositories flow from the Repositories panel, not for auditors', async () => {
    renderAdmin(fakeAdmin([repo()]));
    await userEvent.click(await screen.findByRole('button', { name: 'Add repositories' }));
    expect(await screen.findByRole('region', { name: 'Add repositories' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('region', { name: 'Add repositories' })).not.toBeInTheDocument();
    cleanup();
    renderAdmin(fakeAdmin([repo()]), 'auditor');
    await screen.findByRole('region', { name: 'Repositories' });
    expect(screen.queryByRole('button', { name: 'Add repositories' })).not.toBeInTheDocument();
  });
  it('disables the checkbox of a repo without access', async () => {
    renderAdmin(fakeAdmin([repo({ accessState: 'no_access' })]));
    expect(await screen.findByRole('checkbox', { name: 'Include acme/api' })).toBeDisabled();
    expect(screen.getByText('No access')).toBeInTheDocument();
  });
  it('shows a public repo GitHub no longer shows and lets the admin leave it out, not add it back', async () => {
    renderAdmin(fakeAdmin([repo({ accessState: 'not_public', external: true, included: true })]));
    expect(await screen.findByText('No longer public')).toBeInTheDocument();
    const box = screen.getByRole('checkbox', { name: 'Include acme/api' });
    expect(box).toBeEnabled();
    await userEvent.click(box);
    expect(await screen.findByRole('checkbox', { name: 'Include acme/api' })).toBeDisabled();
  });
  it('runs "Sync repository list"', async () => {
    const api = fakeAdmin([repo()]);
    renderAdmin(api);
    await userEvent.click(await screen.findByRole('button', { name: 'Sync repository list' }));
    expect(await screen.findByText(/2 accessible, 1 new, 0 without access/)).toBeInTheDocument();
  });
  it('adds a public repository, marks it Public and removes it', async () => {
    const api = fakeAdmin([repo({ fullName: 'Aikido-demo-apps/vulnerable-demo-app-1', external: true })]);
    renderAdmin(api);
    expect(await screen.findByText('Public')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Add a public repository'), 'octo/hello');
    await userEvent.click(screen.getByRole('button', { name: 'Add public repository' }));
    expect(api.addPublicRepo).toHaveBeenCalledWith('octo/hello');
    expect(await screen.findByText(/Added public repository octo\/hello/)).toBeInTheDocument();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await userEvent.click(screen.getByRole('button', { name: 'Remove Aikido-demo-apps/vulnerable-demo-app-1' }));
    expect(api.removePublicRepo).toHaveBeenCalledWith('Aikido-demo-apps/vulnerable-demo-app-1');
  });
  it('shows the error when a public repository cannot be added', async () => {
    renderAdmin(fakeAdmin([], { addPublicRepo: vi.fn(async () => { throw new Error('Only public repositories can be added.'); }) }));
    await userEvent.type(await screen.findByLabelText('Add a public repository'), 'octo/private');
    await userEvent.click(screen.getByRole('button', { name: 'Add public repository' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Only public repositories can be added.');
  });
  it('shows an error state when the list cannot be loaded', async () => {
    renderAdmin(fakeAdmin([], { listRepoSettings: vi.fn(async () => { throw new Error('x'); }) }));
    expect(await screen.findByText('Could not load repositories.')).toBeInTheDocument();
  });
});

describe('Admin layout', () => {
  beforeEach(() => window.localStorage.removeItem('findingtrail-admin-advanced'));
  it('shows the setup guide first and keeps the detailed panels under a closed Advanced options', async () => {
    const { container } = renderAdmin(fakeAdmin([]));
    expect(await screen.findByRole('region', { name: 'Setup guide' })).toBeInTheDocument();
    const advanced = container.querySelector('details.admin-advanced') as HTMLDetailsElement;
    expect(advanced.open).toBe(false);
    expect(within(advanced).getByRole('region', { name: 'Repositories' })).toBeInTheDocument();
    await userEvent.click(within(advanced).getByText('Advanced options'));
    expect(advanced.open).toBe(true);
    expect(window.localStorage.getItem('findingtrail-admin-advanced')).toBe('1');
  });
  it('opens Advanced options when returning from the GitHub App install', async () => {
    window.history.replaceState(null, '', '/?installation_id=42&state=abc#/admin');
    const { container } = renderAdmin(fakeAdmin([]));
    await screen.findByRole('region', { name: 'GitHub connection' });
    expect((container.querySelector('details.admin-advanced') as HTMLDetailsElement).open).toBe(true);
  });
});
describe('Admin connection', () => {
  it('Connect GitHub redirects to the install URL', async () => {
    const assign = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign } as unknown as Location);
    const api = fakeAdmin([]);
    renderAdmin(api);
    const card = await screen.findByRole('region', { name: 'GitHub connection' });
    await userEvent.click(await within(card).findByRole('button', { name: 'Connect GitHub' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://github.com/apps/x/installations/new?state=s'));
    vi.restoreAllMocks();
  });
  it('is disabled with an explanation when sync is not configured', async () => {
    renderAdmin(fakeAdmin([], { getGithubStatus: vi.fn(async () => ({ configured: false, connected: false, installations: [] })) }));
    const card = await screen.findByRole('region', { name: 'GitHub connection' });
    expect(await within(card).findByRole('button', { name: 'Connect GitHub' })).toBeDisabled();
    expect(within(card).getByText(/not set up for this deployment/)).toBeInTheDocument();
  });
  it('completes the install return once, strips the query and shows the count', async () => {
    window.history.replaceState(null, '', '/?installation_id=42&state=abc#/admin');
    const api = fakeAdmin([]);
    renderAdmin(api);
    expect(await screen.findByText('Connected to acme. 7 repositories accessible.')).toBeInTheDocument();
    expect(api.completeGithubConnect).toHaveBeenCalledTimes(1);
    expect(api.completeGithubConnect).toHaveBeenCalledWith(42, 'abc');
    expect(window.location.search).toBe('');
    expect(window.location.hash).toBe('#/admin');
  });
  it('shows an error when completing the connection fails', async () => {
    window.history.replaceState(null, '', '/?installation_id=42&state=bad#/admin');
    renderAdmin(fakeAdmin([], { completeGithubConnect: vi.fn(async () => { throw new Error('x'); }) }));
    expect(await screen.findByText(/Could not complete the GitHub connection/)).toBeInTheDocument();
  });
});

describe('Admin sync and settings', () => {
  it('runs backfill only for included GitHub repos with access', async () => {
    const api = fakeAdmin([repo({ included: true }), repo({ fullName: 'acme/web' }), repo({ fullName: 'demo/x', source: 'demo', included: true })]);
    renderAdmin(api);
    await userEvent.click(await screen.findByRole('button', { name: 'Run backfill' }));
    expect(api.startBackfill).toHaveBeenCalledWith(['acme/api']);
    expect(await screen.findByText('Backfill finished.')).toBeInTheDocument();
  });
  it('shows how far a paused repository has read, even when no history start is set', async () => {
    renderAdmin(fakeAdmin([repo({ included: true, syncState: 'pending', cursor: '2026-11-03T12:00:00Z' }), repo({ fullName: 'acme/web', included: true, syncState: 'done', cursor: '2026-12-01T12:00:00Z' })]));
    const table = await screen.findByRole('table', { name: 'Sync state' });
    const rows = within(table).getAllByRole('row');
    expect(rows[1]).toHaveTextContent(/read up to .*2026/);
    expect(rows[2]).not.toHaveTextContent(/read up to/);
  });
  it('repeats backfill passes while repositories keep moving', async () => {
    let n = 0;
    const startBackfill = vi.fn(async () => (++n < 3 ? { status: 'partial' as const, remaining: ['acme/api'] } : { status: 'ok' as const, remaining: [] }));
    const api = fakeAdmin([repo({ included: true })], { startBackfill });
    let cursor = 0;
    (api.listRepoSettings as ReturnType<typeof vi.fn>).mockImplementation(async () => [repo({ included: true, syncState: 'pending', cursor: `2026-01-0${++cursor}T00:00:00Z` })]);
    renderAdmin(api);
    await userEvent.click(await screen.findByRole('button', { name: 'Run backfill' }));
    expect(await screen.findByText('Backfill finished.')).toBeInTheDocument();
    expect(startBackfill).toHaveBeenCalledTimes(3);
  });
  it('disables backfill when nothing is included and shows per-repo errors', async () => {
    renderAdmin(fakeAdmin([repo()]));
    expect(await screen.findByRole('button', { name: 'Run backfill' })).toBeDisabled();
    cleanup();
    renderAdmin(fakeAdmin([repo({ included: true, syncState: 'error', lastError: 'rate_limited' })]));
    expect(await screen.findByText('rate_limited')).toBeInTheDocument();
  });
  it('connects GitLab with a token, never keeps the token on screen, and loads the projects', async () => {
    let connected = false;
    const api = fakeAdmin([], {
      getGitlabStatus: vi.fn(async () => ({ configured: true, connected, host: connected ? 'https://gitlab.com' : null, account: connected ? 'reader' : null })),
      connectGitlab: vi.fn(async () => {
        connected = true;
        return { host: 'https://gitlab.com', account: 'reader' };
      }),
    });
    renderAdmin(api);
    const card = await screen.findByRole('region', { name: 'GitLab connection' });
    expect(await within(card).findByText(/Not connected/)).toBeInTheDocument();
    await userEvent.type(within(card).getByLabelText('Access token'), 'glpat-aaaaaaaaaaaaaaaaaaaa');
    await userEvent.click(within(card).getByRole('button', { name: 'Connect GitLab' }));
    await waitFor(() => expect(api.connectGitlab).toHaveBeenCalledWith('https://gitlab.com', 'glpat-aaaaaaaaaaaaaaaaaaaa'));
    expect(await within(card).findByText(/Connected to https:\/\/gitlab.com as reader\. Load the projects/)).toBeInTheDocument();
    expect(within(card).getByLabelText('Replace the access token')).toHaveValue('');
    await userEvent.click(within(card).getByRole('button', { name: 'Load GitLab projects' }));
    expect(await within(card).findByText(/3 accessible, 2 new/)).toBeInTheDocument();
  });
  it('renders the accounts that are not developers card in Advanced options', async () => {
    renderAdmin(fakeAdmin([]));
    const card = await screen.findByRole('region', { name: 'Accounts that are not developers' });
    expect(card.closest('details.admin-advanced')).not.toBeNull();
    expect(await within(card).findByText(/never counted as developer replies/)).toBeInTheDocument();
  });
  it('renders the Slack notifications panel in Advanced options', async () => {
    renderAdmin(fakeAdmin([]));
    const card = await screen.findByRole('region', { name: 'Slack notifications' });
    expect(card.closest('details.admin-advanced')).not.toBeNull();
    expect(await within(card).findByLabelText('Slack webhook URL')).toBeInTheDocument();
  });
  it('shows GitLab projects with a GitLab label and lets the admin remove them', async () => {
    renderAdmin(fakeAdmin([repo({ fullName: 'gitlab.com/acme/api', source: 'gitlab', included: true })]));
    expect(await screen.findByText('GitLab', { selector: '.pill' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove gitlab.com/acme/api' })).toBeInTheDocument();
  });
  it('saves the cost assumptions and validates them', async () => {
    const api = fakeAdmin([]);
    renderAdmin(api);
    const section = await screen.findByRole('region', { name: 'Cost assumptions' });
    const minutes = await within(section).findByLabelText('Minutes per false positive');
    await userEvent.clear(minutes);
    await userEvent.type(minutes, '0');
    expect(within(section).getByRole('alert')).toHaveTextContent('whole number from 1 to 480');
    expect(within(section).getByRole('button', { name: 'Save cost assumptions' })).toBeDisabled();
    await userEvent.clear(minutes);
    await userEvent.type(minutes, '20');
    await userEvent.selectOptions(within(section).getByLabelText('Currency'), 'EUR');
    await userEvent.click(within(section).getByRole('button', { name: 'Save cost assumptions' }));
    await waitFor(() => expect(api.setCostSettings).toHaveBeenCalledWith({ minutesPerFalsePositive: 20, hourlyRate: 75, currency: 'EUR' }));
  });
  it('lists the scanner tools; every default tool is verified', async () => {
    renderAdmin(fakeAdmin([]));
    const table = await screen.findByRole('table', { name: 'Scanner tools' });
    expect(within(table).getAllByRole('row')).toHaveLength(DEFAULT_TOOLS.length + 1);
    expect(within(table).queryByText('Unverified')).not.toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Enable Dependabot' })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: 'Enable Snyk' })).toBeChecked();
  });
  it('validates a bot pattern, then saves toggled and edited tools', async () => {
    const api = fakeAdmin([]);
    renderAdmin(api);
    const input = await screen.findByLabelText('Bot login pattern for Snyk');
    await userEvent.clear(input);
    await userEvent.type(input, '(');
    expect(screen.getByRole('alert')).toHaveTextContent('valid regular expression');
    expect(screen.getByRole('button', { name: 'Save tools' })).toBeDisabled();
    await userEvent.clear(input);
    await userEvent.type(input, 'snyk-bot');
    await userEvent.click(screen.getByRole('switch', { name: 'Enable Dependabot' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save tools' }));
    const saved = (api.setTools as ReturnType<typeof vi.fn>).mock.calls[0]![0] as typeof DEFAULT_TOOLS;
    expect(saved.find((t) => t.id === 'snyk')!.botPattern).toBe('snyk-bot');
    expect(saved.find((t) => t.id === 'dependabot')!.enabled).toBe(true);
    expect(await screen.findByText('Scanner tools saved.')).toBeInTheDocument();
  });
  it('toggles Show demo data', async () => {
    const api = fakeAdmin([]);
    renderAdmin(api);
    await userEvent.click(await screen.findByRole('switch', { name: 'Show demo data' }));
    expect(api.setDemoMode).toHaveBeenCalledWith(false);
  });
});

describe('Install return at startup', () => {
  it('moves the app to #/admin when GitHub redirects to the site root', async () => {
    const { default: App } = await import('../App');
    window.history.replaceState(null, '', '/?installation_id=42&state=abc#/');
    render(
      <DataProvider source={sourceFromRows(demoRows)}>
        <App />
      </DataProvider>,
    );
    await waitFor(() => expect(window.location.hash).toBe('#/admin'));
    expect(window.location.search).toContain('installation_id=42');
  });
});

describe('Admin guardrail', () => {
  it('shows the guardrail id and version read-only', async () => {
    renderAdmin(fakeAdmin([repo()]));
    expect(await screen.findByText('Guardrail: gr-abc123, version 2 (Classic tier). Every model call must pass it.')).toBeInTheDocument();
  });
  it('says AI is disabled when no guardrail is configured', async () => {
    renderAdmin(fakeAdmin([repo()], { getGuardrail: vi.fn(async () => ({ configured: false, id: '', version: '', tier: 'CLASSIC' })) }));
    expect(await screen.findByText('No guardrail configured: AI is disabled.')).toBeInTheDocument();
  });
  it('shows nothing in demo mode', async () => {
    renderAdmin(fakeAdmin([repo()], { getGuardrail: vi.fn(async () => null) }));
    await screen.findByLabelText('Model');
    expect(screen.queryByTestId('guardrail-info')).toBeNull();
  });
  it('labels blocked runs in recent AI runs', async () => {
    const blocked = {
      id: 'r1', kind: 'classify' as const, trigger: 'manual' as const, modelId: 'us.amazon.ergo-1.0', status: 'failed' as const,
      createdAt: '2026-02-01T10:00:00.000Z', finishedAt: null, inputTokens: null, outputTokens: null, latencyMs: null,
      errorCode: 'guardrail_intervened', filters: {}, report: null,
      stats: {
        guardrail: { blockedInput: 2, masked: 1, policies: { prompt_attack: 1, denied_topic: 1 } },
        blocked: [
          { thread: 't-1', direction: 'input', policies: ['prompt_attack'] },
          { thread: 't-2', direction: 'input', policies: ['denied_topic'] },
        ],
      },
    };
    const source: DataSource = sourceFromRows(demoRows, { admin: fakeAdmin([repo()]), listInsightsRuns: async () => [blocked] });
    render(
      <DataProvider source={source}>
        <Admin role="admin" />
      </DataProvider>,
    );
    const list = await screen.findByRole('region', { name: 'Recent AI runs' });
    expect(within(list).getByText('Blocked by guardrail')).toBeInTheDocument();
    expect(within(list).getByText('2 blocked')).toBeInTheDocument();
    expect(within(list).getByText('Why were 2 threads blocked?')).toBeInTheDocument();
    expect(within(list).getByText('Prompt attack.')).toBeInTheDocument();
    expect(within(list).getByText('Denied topic.')).toBeInTheDocument();
    expect(within(list).getByText('1 answer was masked.')).toBeInTheDocument();
    expect(within(list).getByRole('link', { name: 't-1' })).toHaveAttribute('href', '#/thread/t-1');
    expect(within(list).queryByText('guardrail_intervened')).toBeNull();
  });
});
describe('Admin AI analysis', () => {
  it('saves the model, max tokens and schedule', async () => {
    const api = fakeAdmin([repo()]);
    renderAdmin(api);
    await userEvent.selectOptions(await screen.findByLabelText('Model'), 'us.amazon.nova-pro-v1:0');
    const tokens = screen.getByLabelText('Max output tokens');
    await userEvent.clear(tokens);
    await userEvent.type(tokens, '4000');
    await userEvent.click(screen.getByRole('switch', { name: /Weekly scheduled analysis/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Save AI settings' }));
    expect(api.setAiSettings).toHaveBeenCalledWith({ modelId: 'us.amazon.nova-pro-v1:0', maxTokens: 4000, scheduleEnabled: true });
    expect(await screen.findByText('AI settings saved.')).toBeInTheDocument();
  });
  it('blocks saving an out-of-range token limit', async () => {
    renderAdmin(fakeAdmin([repo()]));
    const tokens = await screen.findByLabelText('Max output tokens');
    await userEvent.clear(tokens);
    await userEvent.type(tokens, '100');
    expect(screen.getByRole('button', { name: 'Save AI settings' })).toBeDisabled();
  });
  it('tests the model and shows id, latency and tokens', async () => {
    const api = fakeAdmin([repo()]);
    renderAdmin(api);
    await userEvent.click(await screen.findByRole('button', { name: 'Test model' }));
    expect(api.testModel).toHaveBeenCalledWith('us.amazon.ergo-1.0');
    expect(await screen.findByText(/Model us\.amazon\.ergo-1\.0: 420 ms, 12 tokens in, 3 tokens out/)).toBeInTheDocument();
  });
  it('shows the fixed message when generating fails', async () => {
    const api = fakeAdmin([repo()], { generateInsights: vi.fn(async () => { throw new Error('Model access is not enabled for this model. Enable it in the Amazon Bedrock console.'); }) });
    renderAdmin(api);
    await userEvent.click(await screen.findByRole('button', { name: 'Generate analysis' }));
    expect(await screen.findByText(/Model access is not enabled/)).toBeInTheDocument();
  });
  it('classifies replies and reports the count', async () => {
    renderAdmin(fakeAdmin([repo()]));
    await userEvent.click(await screen.findByRole('button', { name: 'Classify replies' }));
    expect(await screen.findByText('Classified 4 threads.')).toBeInTheDocument();
  });
});
describe('Admin assistant', () => {
  it('shows the limit and usage, and saves a new limit', async () => {
    const api = fakeAdmin([repo()]);
    renderAdmin(api);
    const input = await screen.findByLabelText('Messages per user per day');
    expect(input).toHaveValue(30);
    expect(await screen.findByTestId('chat-admin-usage')).toHaveTextContent('Today: 12 messages from 3 users. Last 30 days: 5000 tokens in, 900 tokens out.');
    await userEvent.clear(input);
    await userEvent.type(input, '45');
    await userEvent.click(screen.getByRole('button', { name: 'Save assistant limit' }));
    expect(api.setChatLimit).toHaveBeenCalledWith(45);
    expect(await screen.findByText('Assistant limit saved.')).toBeInTheDocument();
  });
  it('shows the global daily ceiling and saves a new one', async () => {
    const api = fakeAdmin([repo()]);
    renderAdmin(api);
    const input = await screen.findByLabelText('Messages for all users per day');
    expect(input).toHaveValue(1000);
    await userEvent.clear(input);
    await userEvent.type(input, '250');
    await userEvent.click(screen.getByRole('button', { name: 'Save daily ceiling' }));
    expect(api.setChatGlobalLimit).toHaveBeenCalledWith(250);
    expect(await screen.findByText('Assistant daily ceiling saved.')).toBeInTheDocument();
  });
  it('blocks an out-of-range global ceiling', async () => {
    renderAdmin(fakeAdmin([repo()]));
    const input = await screen.findByLabelText('Messages for all users per day');
    await userEvent.clear(input);
    await userEvent.type(input, '10001');
    expect(screen.getByRole('button', { name: 'Save daily ceiling' })).toBeDisabled();
  });
  it('blocks an out-of-range limit', async () => {
    renderAdmin(fakeAdmin([repo()]));
    const input = await screen.findByLabelText('Messages per user per day');
    await userEvent.clear(input);
    await userEvent.type(input, '501');
    expect(screen.getByRole('button', { name: 'Save assistant limit' })).toBeDisabled();
  });
});

describe('Admin read-only (auditor)', () => {
  it('shows every section and the banner, with no action control and no request', async () => {
    const api = fakeAdmin([repo({ external: true, included: true })], { getGithubStatus: vi.fn(async () => ({ configured: true, connected: true, installations: [{ installationId: 1, account: 'acme', repositorySelection: 'selected', suspended: false }] })) });
    renderAdmin(api, 'auditor');
    expect(screen.getByTestId('read-only-banner')).toHaveTextContent('Read-only access');
    expect((await screen.findAllByText('acme/api')).length).toBeGreaterThan(0);
    expect(await screen.findByText('acme')).toBeInTheDocument();
    expect(await screen.findByTestId('guardrail-info')).toHaveTextContent('gr-abc123');
    expect(await screen.findByTestId('chat-admin-usage')).toHaveTextContent('12 messages');
    for (const name of [/connect github/i, /sync repository list/i, /add public repository/i, /remove/i, /run backfill/i, /save tools/i, /save ai settings/i, /test model/i, /generate analysis/i, /classify replies/i, /save assistant limit/i, /save daily ceiling/i]) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
    expect(screen.getByRole('checkbox', { name: 'Include acme/api' })).toBeDisabled();
    for (const sw of screen.getAllByRole('switch')) expect(sw).toBeDisabled();
    expect(screen.getByLabelText('Model')).toBeDisabled();
    expect(screen.getByLabelText('Max output tokens')).toBeDisabled();
    expect(screen.getByLabelText('Messages per user per day')).toBeDisabled();
    expect(await screen.findByLabelText('Messages for all users per day')).toBeDisabled();
    for (const fn of ['setRepoIncluded', 'startGithubConnect', 'completeGithubConnect', 'addPublicRepo', 'removePublicRepo', 'syncRepos', 'startBackfill', 'setTools', 'setDemoMode', 'setAiSettings', 'testModel', 'generateInsights', 'classifyReplies', 'correctClassification', 'setChatLimit', 'setChatGlobalLimit'] as const) {
      expect(api[fn]).not.toHaveBeenCalled();
    }
  });
  it('does not complete an install return for an auditor', async () => {
    window.history.replaceState(null, '', '/?installation_id=5&state=s#/admin');
    const api = fakeAdmin([repo()]);
    renderAdmin(api, 'auditor');
    await screen.findAllByText('acme/api');
    expect(api.completeGithubConnect).not.toHaveBeenCalled();
  });
});
