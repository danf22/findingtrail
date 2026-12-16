import { afterEach, describe, expect, it, vi } from 'vitest';
import { NON_FINDING_TYPES, generateDemoDataset, type ChatEvent } from '@findingtrail/domain';
import { createDataSource } from './createDataSource';
import { createDemoSource } from './demoSource';
import { createBackendSource } from './postgrestSource';
import { fakeBackendClient } from './fakeClient';
import { detectMode } from './mode';
import type { DataSource } from './types';
const ds = generateDemoDataset();
const makers: [string, () => DataSource][] = [
  ['demoSource', () => createDemoSource()],
  ['postgrestSource (fake client)', () => createBackendSource(fakeBackendClient(ds).client)],
];
describe.each(makers)('contrato DataSource: %s', (_name, make) => {
  it('lista repos', async () => {
    expect(await make().listRepos()).toEqual(ds.repos.map((r) => r.fullName).sort());
  });
  it('paginates consistently', async () => {
    const s = make();
    const p0 = await s.listThreadRows({}, { page: 0, pageSize: 25 });
    expect(p0.total).toBe(ds.threads.length);
    expect(p0.items).toHaveLength(25);
    expect(p0.pageCount).toBe(Math.ceil(ds.threads.length / 25));
    const ids = new Set<string>();
    for (let p = 0; p < p0.pageCount; p++) {
      (await s.listThreadRows({}, { page: p, pageSize: 25 })).items.forEach((r) => ids.add(r.thread.id));
    }
    expect(ids.size).toBe(ds.threads.length);
    expect((await s.listThreadRows({}, { page: 999, pageSize: 25 })).page).toBe(p0.pageCount - 1);
  });
  it('filtra', async () => {
    const s = make();
    const page = await s.listThreadRows({ severity: 'critical', resolved: false }, { page: 0, pageSize: 500 });
    expect(page.total).toBe(ds.threads.filter((t) => (t.kind === 'inline' || t.kind === 'pull_request') && t.severity === 'critical' && !t.resolved).length);
    expect(page.items.every((r) => r.thread.severity === 'critical' && !r.thread.resolved)).toBe(true);
  });
  it('returns the detail with comments in order', async () => {
    const s = make();
    const id = ds.threads[3].id;
    const d = await s.getThread(id);
    expect(d?.row.thread.id).toBe(id);
    expect(d?.row.pr?.number).toBe(ds.threads[3].prNumber);
    expect(d?.row.comments).toHaveLength(ds.comments.filter((c) => c.threadId === id).length);
    expect(d?.row.comments.map((c) => c.githubId)).toEqual(
      ds.comments.filter((c) => c.threadId === id).map((c) => c.githubId),
    );
    expect(d?.approximate).toBe(false);
    expect(await s.getThread('no-existe')).toBeNull();
  });
  it('derives snapshots and returns the configuration', async () => {
    const s = make();
    const snaps = await s.getSnapshots({});
    expect(snaps.reduce((n, x) => n + x.threadsTotal, 0)).toBe(ds.threads.filter((t) => !NON_FINDING_TYPES.includes(t.findingType)).length);
    expect((await s.getSnapshots({ repo: ds.repos[0].fullName })).every((x) => x.repo === ds.repos[0].fullName)).toBe(true);
    expect((await s.getAppConfig()).demoMode).toBe(true);
  });
});
describe('masking in the data layer', () => {
  const secret = 'AKIA' + 'ABCDEFGHIJKLMNOP';
  const leaky = { ...ds, comments: ds.comments.map((c, i) => (i === 0 ? { ...c, body: `key ${secret}` } : c)) };
  const tid = ds.comments[0].threadId;
  const sources: [string, DataSource][] = [
    ['demo', createDataSource({
      mode: 'demo',
      loadRows: async () => (await import('@findingtrail/domain')).datasetToRows(leaky),
      loadSnapshots: async () => [],
      loadAppConfig: async () => ({ demoMode: true }),
    })],
    ['backend', createBackendSource(fakeBackendClient(leaky).client)],
  ];
  it.each(sources)('%s: el detalle y el listado muestran [REDACTED]', async (_n, s) => {
    const d = await s.getThread(tid);
    const bodies = d!.row.comments.map((c) => c.body).join('\n');
    expect(bodies).toContain('[REDACTED]');
    expect(bodies).not.toContain(secret);
    const rows = await s.listAllThreadRows();
    expect(JSON.stringify(rows)).not.toContain(secret);
  });
});
describe('errors and mode', () => {
  it('propagates the load error and allows retrying', async () => {
    let fail = true;
    const s = createDataSource({
      mode: 'demo',
      loadRows: async () => {
        if (fail) throw new Error('x');
        return [];
      },
      loadSnapshots: async () => [],
      loadAppConfig: async () => ({ demoMode: true }),
    });
    await expect(s.listRepos()).rejects.toThrow();
    fail = false;
    expect(await s.listRepos()).toEqual([]);
  });
  it('backend source fails with a safe message on client errors', async () => {
    const s = createBackendSource(fakeBackendClient(ds, { failList: true }).client);
    await expect(s.listRepos()).rejects.toThrow('Could not load data.');
  });
  it('detectMode', () => {
    expect(detectMode(false, undefined)).toBe('demo');
    expect(detectMode(false, 'amplify')).toBe('demo');
    expect(detectMode(true, undefined)).toBe('amplify');
    expect(detectMode(true, 'demo')).toBe('demo');
  });
  it('without build-time backend constants the default source is the demo one', async () => {
    const { backendConfig } = await import('./backendClient');
    const { createDefaultSource } = await import('./index');
    expect(backendConfig()).toBeNull();
    expect((await createDefaultSource()).mode).toBe('demo');
  });
});

describe('backend source: paging and mapping', () => {
  it('loads more than 1000 rows by paging in blocks of 1000', async () => {
    const t = ds.threads[0];
    const extra = Array.from({ length: 2300 }, (_, i) => ({
      github_id: 9_000_000 + i,
      thread_id: t.id,
      author: 'dev',
      role: 'dev',
      body: `extra ${i}`,
      created_at: '2030-01-01T00:00:00.000Z',
      updated_at: '2030-01-01T00:00:00.000Z',
      deleted: false,
      url: '',
    }));
    const fake = fakeBackendClient(ds, { extraComments: extra });
    const s = createBackendSource(fake.client);
    const d = await s.getThread(t.id);
    expect(d?.row.comments).toHaveLength(ds.comments.filter((c) => c.threadId === t.id).length + 2300);
    const rows = await s.listAllThreadRows();
    expect(rows.reduce((n, r) => n + r.comments.length, 0)).toBe(ds.comments.length + 2300);
    expect(fake.maxBlock()).toBe(1000);
  });
  it('maps snake_case rows to the domain rows', async () => {
    const s = createBackendSource(fakeBackendClient(ds).client);
    const rows = await s.listAllThreadRows();
    const t = ds.threads.find((x) => x.id === rows[0].thread.id)!;
    expect(rows[0].thread).toEqual({ ...t });
    expect(rows[0].pr?.mergedWithOpenFinding).toBe(
      ds.pullRequests.find((p) => p.repo === t.repo && p.number === t.prNumber)?.mergedWithOpenFinding,
    );
  });
});
describe('backend source: export audit', () => {
  it('calls log_export with the filters before returning the CSV', async () => {
    const fake = fakeBackendClient(ds);
    const s = createBackendSource(fake.client);
    const res = await s.exportCsv({ severity: 'high', resolved: false });
    expect(res.kind).toBe('download');
    expect(res.csv.charCodeAt(0)).toBe(0xfeff);
    expect(fake.rpcArgs).toEqual([{ fn: 'log_export', args: { filters: { severity: 'high', resolved: false } } }]);
    const calls = fake.calls;
    expect(calls.indexOf('rpc:log_export')).toBeGreaterThanOrEqual(0);
    expect(calls.indexOf('rpc:log_export')).toBeLessThan(calls.indexOf('from:threads'));
  });
  it('returns no CSV and loads no rows when the audit call fails', async () => {
    const fake = fakeBackendClient(ds, { failRpc: true });
    await expect(createBackendSource(fake.client).exportCsv({})).rejects.toThrow('No file was generated');
    expect(fake.calls).toEqual(['rpc:log_export']);
  });
});

describe('demo data coexistence', () => {
  it('hides rows of demo repos only when demo_mode is false', async () => {
    const shown = fakeBackendClient(ds);
    expect(await createBackendSource(shown.client).listAllThreadRows()).toHaveLength(ds.threads.length);
    const hidden = fakeBackendClient(ds);
    hidden.tables.app_config[0].demo_mode = false;
    const s = createBackendSource(hidden.client);
    expect(await s.listAllThreadRows()).toHaveLength(0);
    expect(await s.listRepos()).toEqual([]);
    expect(await s.getThread(ds.threads[0].id)).toBeNull();
    expect(await s.getSnapshots({})).toEqual([]);
  });
  it('keeps rows of synced github repos when demo_mode is false', async () => {
    const fake = fakeBackendClient(ds);
    fake.tables.app_config[0].demo_mode = false;
    const repo = ds.threads[0].repo;
    fake.tables.repos.find((r) => r.full_name === repo)!.source = 'github';
    const rows = await createBackendSource(fake.client).listAllThreadRows();
    expect(rows.length).toBe(ds.threads.filter((t) => t.repo === repo).length);
    expect(rows.every((r) => r.thread.repo === repo)).toBe(true);
  });
  it('shows demo rows again after the admin turns demo data on', async () => {
    const fake = fakeBackendClient(ds);
    fake.tables.app_config[0].demo_mode = false;
    const s = createBackendSource(fake.client);
    expect(await s.listAllThreadRows()).toHaveLength(0);
    await s.admin!.setDemoMode(true);
    expect(await s.listAllThreadRows()).toHaveLength(ds.threads.length);
  });
});
describe('admin API (backend source)', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('setRepoIncluded issues one update with only `included`', async () => {
    const fake = fakeBackendClient(ds);
    const name = ds.repos[0].fullName;
    await createBackendSource(fake.client).admin!.setRepoIncluded(name, false);
    expect(fake.updates).toEqual([{ table: 'repos', values: { included: false }, eqs: [['full_name', name]] }]);
  });
  it('surfaces a generic message when the update fails', async () => {
    const fake = fakeBackendClient(ds, { failUpdate: true });
    await expect(createBackendSource(fake.client).admin!.setRepoIncluded('x/y', true)).rejects.toThrow('Could not save the change.');
  });
  it('lists repo settings with source and access state', async () => {
    const list = await createBackendSource(fakeBackendClient(ds).client).admin!.listRepoSettings();
    expect(list).toHaveLength(ds.repos.length);
    expect(list[0]).toMatchObject({ source: 'demo', accessState: 'ok' });
  });
  it('calls the Lambda with the bearer token and returns the install URL', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ url: 'https://github.com/apps/x/installations/new?state=s' })));
    vi.stubGlobal('fetch', fetchMock);
    const s = createBackendSource(fakeBackendClient(ds).client, { url: 'https://fn.example/', getToken: async () => 'tok' });
    expect(await s.admin!.startGithubConnect()).toBe('https://github.com/apps/x/installations/new?state=s');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://fn.example/connect/start');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok');
  });
  it('makes no Lambda call without a token or without a configured URL', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const noToken = createBackendSource(fakeBackendClient(ds).client, { url: 'https://fn.example', getToken: async () => null });
    await expect(noToken.admin!.syncRepos()).rejects.toThrow('GitHub request failed');
    const noUrl = createBackendSource(fakeBackendClient(ds).client);
    await expect(noUrl.admin!.syncRepos()).rejects.toThrow('not configured');
    expect(await noUrl.admin!.getGithubStatus()).toEqual({ configured: false, connected: false, installations: [] });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('never exposes the response body in errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('secret-detail ghs_TOKEN', { status: 500 })));
    const s = createBackendSource(fakeBackendClient(ds).client, { url: 'https://fn.example', getToken: async () => 'tok' });
    const err = await s.admin!.syncRepos().catch((e: Error) => e);
    expect((err as Error).message).toBe('GitHub request failed. Try again.');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"forbidden"}', { status: 403 })));
    await expect(s.admin!.startBackfill()).rejects.toThrow('Only admins can do this.');
  });
});
describe('guardrail info', () => {
  afterEach(() => vi.unstubAllGlobals());
  const make = () => createBackendSource(fakeBackendClient(ds).client, { url: 'https://fn.example', getToken: async () => 'tok' }).admin!;
  it('reads the guardrail with GET /ai/guardrail', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ configured: true, id: 'gr1', version: '3', tier: 'CLASSIC' })));
    vi.stubGlobal('fetch', fetchMock);
    expect(await make().getGuardrail()).toEqual({ configured: true, id: 'gr1', version: '3', tier: 'CLASSIC' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://fn.example/ai/guardrail');
    expect(init.method).toBe('GET');
  });
  it('reports an unconfigured guardrail and rejects invalid payloads', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ configured: false, id: null, version: null, tier: 'CLASSIC' }))));
    expect(await make().getGuardrail()).toMatchObject({ configured: false, id: '', version: '' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ configured: true, id: 'gr1', version: 'DRAFT', tier: 'CLASSIC' }))));
    await expect(make().getGuardrail()).rejects.toThrow('GitHub request failed');
  });
  it('is null without a Lambda URL and in demo mode, with no network call', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await createBackendSource(fakeBackendClient(ds).client).admin!.getGuardrail()).toBeNull();
    expect(await createDemoSource().admin!.getGuardrail()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
describe('AI data (backend source)', () => {
  afterEach(() => vi.unstubAllGlobals());
  const endpoint = { url: 'https://fn.example', getToken: async () => 'tok' };
  it('attaches the classification to the rows that have one', async () => {
    const fake = fakeBackendClient(ds);
    const withReply = ds.threads[2].id;
    fake.tables.reply_classifications.push({ thread_id: withReply, label: 'false_positive', confidence: 0.8, source: 'ai', model_id: 'm', classified_at: '2026-01-02T00:00:00Z' });
    fake.tables.reply_classifications.push({ thread_id: ds.threads[3].id, label: 'bogus', confidence: 1, source: 'ai' });
    const s = createBackendSource(fake.client);
    const rows = await s.listAllThreadRows();
    expect(rows.find((r) => r.thread.id === withReply)?.classification).toMatchObject({ label: 'false_positive', confidence: 0.8, source: 'ai' });
    expect(rows.filter((r) => r.classification)).toHaveLength(1);
    expect((await s.getThread(withReply))?.row.classification?.label).toBe('false_positive');
    expect((await s.getThread(ds.threads[4].id))?.row.classification).toBeUndefined();
  });
  it('maps ai_runs newest first', async () => {
    const fake = fakeBackendClient(ds);
    fake.tables.ai_runs.push(
      { id: 'a', kind: 'insights', trigger: 'manual', model_id: 'us.amazon.ergo-1.0', status: 'failed', created_at: '2026-01-01T00:00:00Z', error_code: 'throttled', input_tokens: 10, output_tokens: 2, latency_ms: 50, filters: { repo: 'x/y' }, report: null, stats: {} },
      { id: 'b', kind: 'classify', trigger: 'schedule', model_id: 'm', status: 'succeeded', created_at: '2026-01-03T00:00:00Z', filters: {}, report: null, stats: { classified: 3 } },
    );
    const runs = await createBackendSource(fake.client).listInsightsRuns();
    expect(runs.map((r) => r.id)).toEqual(['b', 'a']);
    expect(runs[1]).toMatchObject({ errorCode: 'throttled', inputTokens: 10, filters: { repo: 'x/y' }, report: null });
    expect(runs[0]).toMatchObject({ kind: 'classify', trigger: 'schedule', inputTokens: null });
  });
  it('reads AI settings with defaults and saves them with one update', async () => {
    const fake = fakeBackendClient(ds);
    const admin = createBackendSource(fake.client).admin!;
    expect(await admin.getAiSettings()).toEqual({ modelId: 'us.amazon.ergo-1.0', maxTokens: 8192, scheduleEnabled: false });
    await admin.setAiSettings({ modelId: 'us.amazon.nova-pro-v1:0', maxTokens: 4000, scheduleEnabled: true });
    expect(fake.updates.at(-1)).toEqual({
      table: 'app_config',
      values: { ai_model_id: 'us.amazon.nova-pro-v1:0', ai_max_tokens: 4000, ai_schedule_enabled: true },
      eqs: [['id', 'singleton']],
    });
    expect(await admin.getAiSettings()).toEqual({ modelId: 'us.amazon.nova-pro-v1:0', maxTokens: 4000, scheduleEnabled: true });
  });
  it('reads and saves the accounts that are not developers with one update, and refuses an invalid list', async () => {
    const fake = fakeBackendClient(ds);
    fake.tables.app_config[0].non_developer_accounts = ['ci-helper', 'bad name'];
    const admin = createBackendSource(fake.client).admin!;
    expect((await admin.getAdminSettings()).nonDevelopers).toEqual([]);
    await admin.setNonDeveloperAccounts(['ci-helper', 'Build.User']);
    expect(fake.updates.at(-1)).toEqual({ table: 'app_config', values: { non_developer_accounts: ['ci-helper', 'Build.User'] }, eqs: [['id', 'singleton']] });
    expect((await admin.getAdminSettings()).nonDevelopers).toEqual(['ci-helper', 'Build.User']);
    const before = fake.updates.length;
    await expect(admin.setNonDeveloperAccounts(['a', 'A'])).rejects.toThrow('Invalid accounts.');
    expect(fake.updates).toHaveLength(before);
  });
  it.each([
    [409, 'An analysis is already running. Try again in a few minutes.'],
    [424, 'Model access is not enabled for this model. Enable it in the Amazon Bedrock console.'],
    [429, 'The model is busy. Try again shortly.'],
    [502, 'The model call failed. Try again.'],
    [503, 'AI analysis is not available in this deployment.'],
  ])('maps status %i of the AI routes to a fixed message', async (status, text) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"secret-body"}', { status })));
    const admin = createBackendSource(fakeBackendClient(ds).client, endpoint).admin!;
    for (const call of [() => admin.testModel(), () => admin.generateInsights({}), () => admin.classifyReplies()]) {
      await expect(call()).rejects.toThrow(text);
    }
  });
  it('posts the scope and maps the responses', async () => {
    const fetchMock = vi.fn(async (url: string) =>
      new Response(JSON.stringify(url.endsWith('/ai/test') ? { modelId: 'm', latencyMs: 9, inputTokens: 4, outputTokens: 1 } : url.endsWith('/ai/classify') ? { status: 'partial', stats: { classified: 5, remaining: 7, skipped: 3, blocked: [{ thread: 'x#1' }, { thread: 'x#2' }] } } : { status: 'succeeded' })),
    );
    vi.stubGlobal('fetch', fetchMock);
    const admin = createBackendSource(fakeBackendClient(ds).client, endpoint).admin!;
    expect(await admin.generateInsights({ repo: 'a/b', from: '2026-01-01' })).toEqual({ status: 'succeeded' });
    expect(JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toEqual({ repo: 'a/b', from: '2026-01-01' });
    expect(await admin.testModel('m')).toEqual({ modelId: 'm', latencyMs: 9, inputTokens: 4, outputTokens: 1 });
    expect(await admin.classifyReplies()).toEqual({ status: 'partial', classified: 5, remaining: 7, skipped: 3, blocked: 2 });
  });
  it('maps the counts stored in sync_runs.progress and ignores invalid ones', async () => {
    const fake = fakeBackendClient(ds);
    fake.tables.sync_runs.push(
      { id: 'a', type: 'backfill', repo: 'x/y', started_at: '2026-01-02T00:00:00Z', status: 'ok', progress: { mergeRequests: 90, skippedEmpty: 40, comments: 3 } },
      { id: 'b', type: 'backfill', repo: 'x/y', started_at: '2026-01-01T00:00:00Z', status: 'ok', progress: { mergeRequests: 'many', skippedEmpty: -1 } },
      { id: 'c', type: 'backfill', repo: 'x/y', started_at: '2025-12-31T00:00:00Z', status: 'ok', progress: {} },
    );
    const runs = await createBackendSource(fake.client).admin!.listSyncRuns();
    expect(runs.map((r) => r.progress)).toEqual([{ mergeRequests: 90, skippedEmpty: 40, comments: 3 }, undefined, undefined]);
  });
  it('applies the author rules with POST /rerole, sends the cursor and maps the answer', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ status: 'partial', checked: '40', changed: 3, removed: 1, next: { phase: 'threads', after: 'a#1' } })));
    vi.stubGlobal('fetch', fetchMock);
    const admin = createBackendSource(fakeBackendClient(ds).client, endpoint).admin!;
    expect(await admin.applyRoles()).toEqual({ status: 'partial', checked: 40, changed: 3, removed: 1, next: { phase: 'threads', after: 'a#1' } });
    await admin.applyRoles({ phase: 'threads' });
    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][];
    expect(calls[0]![0]).toBe('https://fn.example/rerole');
    expect(JSON.parse(calls[0]![1].body as string)).toEqual({});
    expect(JSON.parse(calls[1]![1].body as string)).toEqual({ next: { phase: 'threads' } });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"forbidden"}', { status: 403 })));
    await expect(admin.applyRoles()).rejects.toThrow('Only admins can do this.');
  });
  it('applyRoles is refused in demo mode', async () => {
    const s = createDemoSource();
    await expect(s.admin!.applyRoles()).rejects.toThrow();
  });
  it('corrects a classification through the rpc and resets cached rows', async () => {
    const fake = fakeBackendClient(ds);
    const s = createBackendSource(fake.client);
    const id = ds.threads[0].id;
    expect((await s.listAllThreadRows()).some((r) => r.classification)).toBe(false);
    await s.admin!.correctClassification(id, 'risk_accepted');
    expect(fake.rpcArgs.at(-1)).toEqual({ fn: 'correct_classification', args: { p_thread_id: id, p_label: 'risk_accepted' } });
    const row = (await s.listAllThreadRows()).find((r) => r.thread.id === id);
    expect(row?.classification).toMatchObject({ label: 'risk_accepted', source: 'admin' });
  });
  it('fails with a generic message when the rpc fails', async () => {
    const s = createBackendSource(fakeBackendClient(ds, { failRpc: true }).client);
    await expect(s.admin!.correctClassification('x', 'other')).rejects.toThrow('Could not save the change.');
  });
});
describe('AI data (demo source)', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('serves classifications and sample runs without any network call', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const s = createDemoSource();
    const rows = await s.listAllThreadRows();
    expect(rows.some((r) => r.classification)).toBe(true);
    const runs = await s.listInsightsRuns();
    expect(runs.length).toBeGreaterThan(0);
    expect(runs[0].report?.tools.length).toBeGreaterThan(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('generates a new sample run for the selected scope and keeps settings in memory', async () => {
    const s = createDemoSource();
    const before = (await s.listInsightsRuns()).length;
    const repo = ds.repos[0].fullName;
    await s.admin!.generateInsights({ repo });
    const runs = await s.listInsightsRuns();
    expect(runs).toHaveLength(before + 1);
    expect(runs[0].filters).toEqual({ repo });
    expect(runs[0].report?.metrics.reduce((n, m) => n + m.threads, 0)).toBeGreaterThan(0);
    await s.admin!.setAiSettings({ modelId: 'us.amazon.nova-lite-v1:0', maxTokens: 1000, scheduleEnabled: true });
    expect(await s.admin!.getAiSettings()).toEqual({ modelId: 'us.amazon.nova-lite-v1:0', maxTokens: 1000, scheduleEnabled: true });
    expect(await s.admin!.testModel()).toMatchObject({ latencyMs: 0, inputTokens: 0, outputTokens: 0 });
    expect(await s.admin!.classifyReplies()).toEqual({ status: 'ok', classified: 0, remaining: 0, skipped: 0, blocked: 0 });
  });
  it('updates the classification of a thread', async () => {
    const s = createDemoSource();
    const row = (await s.listAllThreadRows()).find((r) => r.classification && r.classification.label !== 'question')!;
    await s.admin!.correctClassification(row.thread.id, 'question');
    const after = (await s.getThread(row.thread.id))!.row;
    expect(after.classification).toMatchObject({ label: 'question', source: 'admin', confidence: 1 });
  });
});

describe('chat API (backend source)', () => {
  const sse = (lines: object[]) => lines.map((l) => JSON.stringify(l)).join('\n') + '\n';
  const make = (chatUrl = 'https://chat.example') => {
    const fake = fakeBackendClient(ds);
    const source = createBackendSource(fake.client, { url: '', chatUrl, getToken: async () => 'tok' });
    return { fake, source };
  };
  const body = (text: string, chunkSize = 7) => {
    const bytes = new TextEncoder().encode(text);
    let i = 0;
    return new ReadableStream<Uint8Array>({
      pull(c) {
        if (i >= bytes.length) return c.close();
        c.enqueue(bytes.slice(i, (i += chunkSize)));
      },
    });
  };
  afterEach(() => vi.unstubAllGlobals());
  it('is absent without a chat URL', () => {
    expect(make('').source.chat).toBeUndefined();
    expect(make().source.chat).toBeDefined();
  });
  it('reads usage, conversations and messages, and deletes a conversation', async () => {
    const { fake, source } = make();
    fake.tables.chat_conversations.push({ id: 'c1', title: 'Hello', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' });
    fake.tables.chat_messages.push({ id: 'm1', conversation_id: 'c1', role: 'user', content: 'hi', created_at: '2026-01-01T00:00:00Z' });
    expect(await source.chat!.getUsage()).toEqual({ used: 3, limit: 30 });
    expect(await source.chat!.listConversations()).toEqual([{ id: 'c1', title: 'Hello', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }]);
    expect(await source.chat!.getMessages('c1')).toEqual([{ id: 'm1', role: 'user', content: 'hi', createdAt: '2026-01-01T00:00:00Z' }]);
    await source.chat!.deleteConversation('c1');
    expect(fake.deletes).toEqual([{ table: 'chat_conversations', eqs: [['id', 'c1']] }]);
  });
  it('streams NDJSON events across chunk boundaries with the bearer token', async () => {
    const { source } = make();
    const text = sse([
      { type: 'meta', conversationId: 'c1', quota: { used: 1, limit: 30 } },
      { type: 'tool', name: 'get_metrics_summary' },
      { type: 'delta', text: 'Hel' },
      { type: 'delta', text: 'lo' },
      { type: 'followups', items: ['a', 'b'] },
      { type: 'done', messageId: 'm2', usage: { inputTokens: 1, outputTokens: 2, toolCalls: 1 }, quota: { used: 1, limit: 30 } },
    ]);
    const fetchMock = vi.fn(async () => new Response(body(text), { status: 200, headers: { 'content-type': 'application/x-ndjson' } }));
    vi.stubGlobal('fetch', fetchMock);
    const events: string[] = [];
    await source.chat!.sendMessage({ text: 'hi' }, (e) => events.push(e.type === 'delta' ? `delta:${e.text}` : e.type));
    expect(events).toEqual(['meta', 'tool', 'delta:Hel', 'delta:lo', 'followups', 'done']);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://chat.example/chat/message');
    expect(init.headers).toMatchObject({ authorization: 'Bearer tok' });
    expect(JSON.parse(init.body as string)).toEqual({ message: 'hi' });
  });
  it('re-validates dashboard events and sends the draft with the next message', async () => {
    const { source } = make();
    const good = { title: 'Risk', spec: { version: 1, widgets: [{ id: 'trend', type: 'trend', weeks: 12, filters: {} }] } };
    const bad = { title: 'Bad', spec: { version: 1, widgets: [{ id: 'x', type: 'sql' }] } };
    const text = sse([
      { type: 'meta', conversationId: 'c1', quota: { used: 1, limit: 30 } },
      { type: 'dashboard', draft: bad },
      { type: 'dashboard', draft: good },
      { type: 'done', messageId: 'm2', usage: { inputTokens: 1, outputTokens: 2, toolCalls: 1 }, quota: { used: 1, limit: 30 } },
    ]);
    const fetchMock = vi.fn(async () => new Response(body(text), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const events: ChatEvent[] = [];
    await source.chat!.sendMessage({ text: 'add a kpi', draft: good as never }, (e) => events.push(e));
    expect(events.map((e) => e.type)).toEqual(['meta', 'dashboard', 'done']);
    expect(events[1]).toMatchObject({ type: 'dashboard', draft: { title: 'Risk' } });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ message: 'add a kpi', draft: good });
  });
  it('treats blocked as terminal and drops invalid blocked events', async () => {
    const { source } = make();
    const text = sse([
      { type: 'meta', conversationId: 'c1', quota: { used: 1, limit: 30 } },
      { type: 'blocked', messageId: 'm9', direction: 'sideways', quota: { used: 1, limit: 30 } },
      { type: 'blocked', messageId: 'm9', direction: 'output', quota: { used: 2, limit: 30 } },
    ]);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body(text), { status: 200 })));
    const events: unknown[] = [];
    await source.chat!.sendMessage({ text: 'hi' }, (e) => events.push(e));
    expect(events).toEqual([
      { type: 'meta', conversationId: 'c1', quota: { used: 1, limit: 30 } },
      { type: 'blocked', messageId: 'm9', direction: 'output', quota: { used: 2, limit: 30 } },
    ]);
  });
  it('marks stored messages blocked from their guardrail counts', async () => {
    const { fake, source } = make();
    const row = { conversation_id: 'c1', role: 'assistant', content: 'x', created_at: '2026-01-01T00:00:00Z' };
    fake.tables.chat_messages.push(
      { ...row, id: 'a', guardrail: { blockedInput: 1 } },
      { ...row, id: 'b', guardrail: { masked: 2 } },
      { ...row, id: 'c', guardrail: null },
    );
    const list = await source.chat!.getMessages('c1');
    expect(list.map((m) => [m.id, m.blocked === true])).toEqual([['a', true], ['b', false], ['c', false]]);
  });
  it('maps quota, availability and failure statuses to fixed messages', async () => {
    const { source } = make();
    const send = () => source.chat!.sendMessage({ text: 'hi' }, () => {});
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'quota_exceeded', used: 30, limit: 30 }), { status: 429 })));
    await expect(send()).rejects.toThrow("You reached today's limit of 30 messages. It resets at 00:00 UTC.");
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'capacity_exceeded' }), { status: 429 })));
    await expect(send()).rejects.toThrow("The assistant reached its daily limit for all users. It resets at 00:00 UTC.");
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"ai_unavailable"}', { status: 503 })));
    await expect(send()).rejects.toThrow('The assistant is not available in this deployment.');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('secret server text', { status: 500 })));
    await expect(send()).rejects.toThrow('The assistant could not answer. Try again.');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body(sse([{ type: 'meta', conversationId: 'c', quota: { used: 1, limit: 30 } }])), { status: 200 })));
    await expect(send()).rejects.toThrow('The answer was interrupted. Try again.');
  });
  it('reads the admin limit and usage and clamps the saved limit', async () => {
    const fake = fakeBackendClient(ds);
    const admin = createBackendSource(fake.client).admin!;
    expect(await admin.getChatLimit()).toBe(30);
    expect(await admin.getChatUsage()).toEqual({ messagesToday: 5, usersToday: 2, inputTokens30d: 1200, outputTokens30d: 340 });
    await admin.setChatLimit(9999);
    expect(fake.updates.at(-1)?.values).toEqual({ chat_daily_limit: 500 });
    expect(await admin.getChatGlobalLimit()).toBe(1000);
    await admin.setChatGlobalLimit(99999);
    expect(fake.updates.at(-1)?.values).toEqual({ chat_global_daily_limit: 10000 });
  });
});
describe('chat API (demo source)', () => {
  it('streams a labelled sample answer, counts usage and enforces the limit', async () => {
    const s = createDemoSource();
    expect(s.chat!.sample).toBe(true);
    const events: string[] = [];
    let text = '';
    await s.chat!.sendMessage({ text: 'Which critical findings were merged and are still unresolved?' }, (e) => {
      events.push(e.type);
      if (e.type === 'delta') text += e.text;
    });
    expect(events[0]).toBe('meta');
    expect(events.at(-1)).toBe('done');
    expect(text).toMatch(/critical findings were merged/);
    expect(await s.chat!.getUsage()).toEqual({ used: 1, limit: 30 });
    const [conv] = await s.chat!.listConversations();
    const messages = await s.chat!.getMessages(conv.id);
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(messages[1].sample).toBe(true);
    await s.admin!.setChatLimit(1);
    await expect(s.chat!.sendMessage({ text: 'again' }, () => {})).rejects.toThrow("You reached today's limit of 1 messages.");
    await s.chat!.deleteConversation(conv.id);
    expect(await s.chat!.listConversations()).toEqual([]);
  });
});
const SPEC = { version: 1, widgets: [{ id: 'age', type: 'backlog_age' }] };
const dashRow = (id: string, owner: string, extra: Record<string, unknown> = {}) => ({
  id,
  owner_id: owner,
  title: `Dashboard ${id}`,
  spec: SPEC,
  published: false,
  published_at: null,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-02T00:00:00.000Z',
  ...extra,
});
describe('dashboards API (backend source, fake client)', () => {
  const make = (opts: Parameters<typeof fakeBackendClient>[1] = {}) => {
    const fake = fakeBackendClient(ds, opts);
    const s = createBackendSource(fake.client, { url: '', getToken: async () => null, getUserId: async () => 'user-a' });
    return { fake, api: s.dashboards! };
  };
  it('lists own and published dashboards newest first and marks the own ones', async () => {
    const { fake, api } = make();
    fake.tables.dashboards.push(
      dashRow('1', 'user-a', { updated_at: '2026-01-02T00:00:00.000Z' }),
      dashRow('2', 'user-b', { published: true, published_at: '2026-01-05T00:00:00.000Z', updated_at: '2026-01-05T00:00:00.000Z' }),
    );
    const list = await api.list();
    expect(list.map((d) => [d.id, d.mine, d.published])).toEqual([['2', false, true], ['1', true, false]]);
    expect(api.sample).toBe(false);
  });
  it('drops rows whose stored spec is invalid', async () => {
    const { fake, api } = make();
    fake.tables.dashboards.push(dashRow('ok', 'user-a'), dashRow('bad', 'user-a', { spec: { version: 1, widgets: [{ id: 'x', type: 'nope' }] } }));
    expect((await api.list()).map((d) => d.id)).toEqual(['ok']);
  });
  it('creates with a generated id, the signed-in owner and no published flag', async () => {
    const { fake, api } = make();
    const saved = await api.create({ title: 'My view', spec: SPEC as never });
    const insert = fake.inserts.at(-1)!;
    expect(insert.table).toBe('dashboards');
    expect(insert.values).toEqual({ id: saved.id, owner_id: 'user-a', title: 'My view', spec: expect.any(Object) });
    expect(insert.values.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(insert.values).not.toHaveProperty('published');
    expect(saved).toMatchObject({ mine: true, published: false });
  });
  it('rejects an invalid draft before writing', async () => {
    const { fake, api } = make();
    await expect(api.create({ title: '', spec: SPEC as never })).rejects.toThrow('Could not save the dashboard.');
    expect(fake.inserts).toHaveLength(0);
  });
  it('maps the cap and permission errors to fixed messages', async () => {
    await expect(make({ failInsert: { code: '54000' } }).api.create({ title: 'x', spec: SPEC as never })).rejects.toThrow(
      'You reached the limit of 20 dashboards. Delete one first.',
    );
    await expect(make({ failInsert: { code: '42501' } }).api.create({ title: 'x', spec: SPEC as never })).rejects.toThrow('You do not have permission to do that.');
    await expect(make({ failInsert: { code: 'XX000' } }).api.create({ title: 'x', spec: SPEC as never })).rejects.toThrow('Could not save the dashboard.');
  });
  it('updates, deletes and publishes by id and sends only the changed columns', async () => {
    const { fake, api } = make();
    await api.update('d1', { title: 'Renamed' });
    expect(fake.updates.at(-1)).toEqual({ table: 'dashboards', values: { title: 'Renamed' }, eqs: [['id', 'd1']] });
    await api.setPublished('d1', true);
    expect(fake.updates.at(-1)).toEqual({ table: 'dashboards', values: { published: true }, eqs: [['id', 'd1']] });
    await api.setPublished('d1', false);
    expect(fake.rpcArgs.at(-1)).toEqual({ fn: 'unpublish_dashboard', args: { p_id: 'd1' } });
    await api.remove('d1');
    expect(fake.deletes.at(-1)).toEqual({ table: 'dashboards', eqs: [['id', 'd1']] });
  });
});
describe('dashboards API (demo source)', () => {
  it('saves in memory, publishes and enforces the cap of 20', async () => {
    const api = createDemoSource().dashboards!;
    expect(api.sample).toBe(true);
    expect(await api.list()).toEqual([]);
    const first = await api.create({ title: 'One', spec: SPEC as never });
    await api.update(first.id, { title: 'Uno' });
    await api.setPublished(first.id, true);
    expect(await api.list()).toMatchObject([{ id: first.id, title: 'Uno', published: true, mine: true }]);
    for (let i = 1; i < 20; i++) await api.create({ title: `D${i}`, spec: SPEC as never });
    await expect(api.create({ title: 'Too many', spec: SPEC as never })).rejects.toThrow('You reached the limit of 20 dashboards. Delete one first.');
    await api.remove(first.id);
    expect(await api.list()).toHaveLength(19);
  });
});
