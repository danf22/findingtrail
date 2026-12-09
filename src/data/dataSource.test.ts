import { afterEach, describe, expect, it, vi } from 'vitest';
import { NON_FINDING_TYPES, generateDemoDataset } from '@aikido-insights/domain';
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
    expect(page.total).toBe(ds.threads.filter((t) => t.kind === 'inline' && t.severity === 'critical' && !t.resolved).length);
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
      loadRows: async () => (await import('@aikido-insights/domain')).datasetToRows(leaky),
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
