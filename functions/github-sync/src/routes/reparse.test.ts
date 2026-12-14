import { describe, expect, it } from 'vitest';
import type { Ctx } from '../context';
import { createGithubClient } from '../github/client';
import { clearAdvisoryCache } from '../sync/advisories';
import { fakeDb } from '../testing/fakeDb';
import { fakeFetch, jsonRes } from '../testing/fakeGithub';
import { reparseThreads } from './reparse';

type Rec = Record<string, unknown>;
const NOW = Date.parse('2026-02-01T00:00:00Z');
const thread = (id: string, tool: string, pr: number, extra: Rec = {}): Rec => ({
  id, repo: 'acme/a', pr_number: pr, kind: 'conversation', tool, path: null, line: null,
  finding_type: tool === 'snyk' ? 'unknown' : tool === 'sonarqube' ? 'code_quality' : 'dependencies', severity: 'unknown',
  resolved: false, created_at: '2026-01-10T00:00:00Z', ...extra,
});
const comment = (id: number, threadId: string, body: string, role = 'aikido', at = '2026-01-10T00:00:00Z'): Rec => ({ github_id: id, thread_id: threadId, role, body, created_at: at, author: 'bot' });
const SONAR = '## **Quality Gate failed**  \nFailed conditions  \n[D Security Rating on New Code](x) (required ≥ A)';
const MERGE_RISK = '![Merge Risk: High](https://img.shields.io/badge/x) This upgrade includes breaking changes.';
const vulnPage = (nodes: unknown[]) => jsonRes({ data: { securityVulnerabilities: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } } });

function setup(seed: Record<string, Rec[]>, clock = { now: NOW }) {
  clearAdvisoryCache();
  const db = fakeDb({ app_config: [{ id: 'singleton' }], repos: [{ full_name: 'acme/a', installation_id: 42 }], ...seed });
  const gh = fakeFetch({
    'GET /repos/acme/a/pulls/1': () => jsonRes({ number: 1, title: 'Bump nanoid from 3.3.7 to 3.3.8', body: 'Bumps [nanoid](x) from 3.3.7 to 3.3.8.', head: { ref: 'dependabot/npm_and_yarn/nanoid-3.3.8' } }),
    'GET /repos/acme/a/pulls/2': () => jsonRes({ number: 2, title: 'Bump left-pad from 1.0.0 to 1.1.0', body: '', head: { ref: 'dependabot/npm_and_yarn/left-pad-1.1.0' } }),
    'POST /graphql': (c) => {
      const v = JSON.parse(c.body!).variables as Rec;
      return vulnPage(v.p === 'nanoid' ? [{ package: { ecosystem: 'NPM', name: 'nanoid' }, vulnerableVersionRange: '< 3.3.8', advisory: { ghsaId: 'GHSA-mwcw', severity: 'MODERATE', withdrawnAt: null } }] : []);
    },
  });
  const logs: Rec[] = [];
  const ctx = {
    service: db.db,
    now: () => clock.now,
    log: (e: Rec) => logs.push(e),
    installationClient: () => createGithubClient({ fetch: gh.fetch, token: async () => 't', sleep: async () => undefined, now: () => clock.now }),
  } as unknown as Ctx;
  return { ctx, db, gh, logs, clock };
}
const body = (r: { body: unknown }) => r.body as Rec;
const byId = (rows: Rec[], id: string) => rows.find((t) => t.id === id);

describe('reparseThreads', () => {
  it('re-parses SonarQube and Snyk from the stored first scanner comment and Dependabot from GitHub', async () => {
    const s = setup({
      threads: [thread('s1', 'sonarqube', 3), thread('k1', 'snyk', 4), thread('d1', 'dependabot', 1), thread('d2', 'dependabot', 2), thread('d3', 'dependabot', 1, { id: 'd3' })],
      comments: [comment(11, 's1', SONAR), comment(12, 's1', 'Fixed now', 'dev', '2026-01-11T00:00:00Z'), comment(21, 'k1', MERGE_RISK)],
    });
    const r = await reparseThreads(s.ctx, {}, NOW + 300_000);
    expect(r.statusCode).toBe(200);
    expect(body(r)).toMatchObject({ status: 'ok', checked: 5, changed: 5, skipped: 0, next: null });
    const rows = s.db.rows('threads');
    expect(byId(rows, 's1')).toMatchObject({ finding_type: 'sast', severity: 'high', repo: 'acme/a', resolved: false });
    expect(byId(rows, 'k1')).toMatchObject({ finding_type: 'upgrade_risk', severity: 'info' });
    expect(byId(rows, 'd1')).toMatchObject({ finding_type: 'dependencies', severity: 'medium' });
    expect(byId(rows, 'd3')).toMatchObject({ finding_type: 'dependencies', severity: 'medium' });
    expect(byId(rows, 'd2')).toMatchObject({ finding_type: 'dependency_update', severity: 'info' });
    // Two threads of PR 1 share one pull request read.
    expect(s.gh.calls.filter((c) => c.url.endsWith('/pulls/1'))).toHaveLength(1);
  });

  it('writes only threads whose finding changed and is idempotent', async () => {
    const s = setup({ threads: [thread('k1', 'snyk', 4, { finding_type: 'upgrade_risk', severity: 'info' })], comments: [comment(21, 'k1', MERGE_RISK)] });
    expect(body(await reparseThreads(s.ctx, { tools: ['snyk'] }, NOW + 300_000))).toMatchObject({ checked: 1, changed: 0 });
    expect(s.db.writes.filter((w) => w.startsWith('upsert:threads'))).toHaveLength(0);
  });

  it('uses the stored PR title when GitHub no longer returns the PR', async () => {
    const s = setup({
      threads: [thread('d8', 'dependabot', 8), thread('d9', 'dependabot', 9)],
      pull_requests: [{ repo: 'acme/a', number: 8, title: 'build(deps): Bump nanoid from 3.3.7 to 3.3.8' }],
    });
    expect(body(await reparseThreads(s.ctx, { tools: ['dependabot'] }, NOW + 300_000))).toMatchObject({ checked: 2, changed: 1, skipped: 1 });
    expect(byId(s.db.rows('threads'), 'd8')).toMatchObject({ finding_type: 'dependencies', severity: 'medium' });
    // No PR on GitHub and no stored title: left alone.
    expect(byId(s.db.rows('threads'), 'd9')).toMatchObject({ severity: 'unknown' });
    const q = s.gh.calls.find((c) => c.body?.includes('securityVulnerabilities'));
    expect(JSON.parse(q!.body!).variables).toMatchObject({ p: 'nanoid', e: null });
  });

  it('stops with partial near the deadline, keeps the work done and resumes from the cursor', async () => {
    const clock = { now: NOW };
    const s = setup({ threads: [thread('a1', 'snyk', 4), thread('a2', 'snyk', 5)], comments: [comment(1, 'a1', MERGE_RISK), comment(2, 'a2', MERGE_RISK)] }, clock);
    let reads = 0;
    const from = s.db.db.from.bind(s.db.db);
    s.db.db.from = (t: string) => {
      // The second comment read happens after the deadline.
      if (t === 'comments' && ++reads === 1) clock.now = NOW + 290_000;
      return from(t);
    };
    const first = body(await reparseThreads(s.ctx, { tools: ['snyk'] }, NOW + 300_000));
    expect(first).toMatchObject({ status: 'partial', changed: 1, next: { tool: 'snyk', offset: 1 } });
    expect(byId(s.db.rows('threads'), 'a1')).toMatchObject({ finding_type: 'upgrade_risk' });
    clock.now = NOW;
    const second = body(await reparseThreads(s.ctx, { tools: ['snyk'], next: first.next }, NOW + 300_000));
    expect(second).toMatchObject({ status: 'ok', checked: 1, changed: 1 });
    expect(byId(s.db.rows('threads'), 'a2')).toMatchObject({ finding_type: 'upgrade_risk' });
  });

  it('rates stored Aikido AI code review threads as info and leaves AutoFix threads alone', async () => {
    const AI = 'Prefer a plain callback here.\n<details>\n<summary>**:sparkles: AI Reasoning**</summary>\nSynthetic reasoning text.\n</details>';
    const AUTOFIX = '**Fix 1 issue** [Aikido] Fix 1 critical issue in synthetic-lib';
    const s = setup({
      threads: [
        thread('a1', 'aikido', 3, { kind: 'inline', path: 'src/a.ts', finding_type: 'code_quality' }),
        thread('a2', 'aikido', 3, { finding_type: 'autofix', severity: 'high' }),
      ],
      comments: [comment(1, 'a1', AI), comment(2, 'a1', 'Fixed', 'dev', '2026-01-11T00:00:00Z'), comment(3, 'a2', AUTOFIX)],
    });
    const r = await reparseThreads(s.ctx, { tools: ['aikido'] }, NOW + 300_000);
    expect(body(r)).toMatchObject({ status: 'ok', checked: 2, changed: 1, skipped: 1 });
    expect(byId(s.db.rows('threads'), 'a1')).toMatchObject({ finding_type: 'code_quality', severity: 'info' });
    expect(byId(s.db.rows('threads'), 'a2')).toMatchObject({ finding_type: 'autofix', severity: 'high' });
  });
  it('answers partial with the error code when a read fails, keeping the work done', async () => {
    const s = setup({ threads: [thread('k1', 'snyk', 4), thread('k2', 'snyk', 5)], comments: [comment(1, 'k1', MERGE_RISK), comment(2, 'k2', MERGE_RISK)] });
    let reads = 0;
    const from = s.db.db.from.bind(s.db.db);
    s.db.db.from = (t: string) => {
      if (t === 'comments' && ++reads === 2) throw new Error('fetch failed');
      return from(t);
    };
    const r = await reparseThreads(s.ctx, { tools: ['snyk'] }, NOW + 300_000);
    expect(r.statusCode).toBe(200);
    expect(body(r)).toMatchObject({ status: 'partial', changed: 1, error: 'fetch', next: { tool: 'snyk', offset: 1 } });
    expect(byId(s.db.rows('threads'), 'k1')).toMatchObject({ finding_type: 'upgrade_risk' });
  });
  it('rejects unknown tools and a bad cursor', async () => {
    const s = setup({});
    for (const input of [{ tools: ['gitlab'] }, { tools: [] }, { tools: 'snyk' }, { tools: ['snyk'], next: { tool: 'wiz', offset: 0 } }, { next: { tool: 'snyk', offset: -1 } }]) {
      expect((await reparseThreads(s.ctx, input, NOW + 300_000)).statusCode).toBe(400);
    }
  });
  it('recomputes a Continuum thread from its stored root comment', async () => {
    const root = '## Risk assessment\n\n**Severity: Critical**\n\nInvented text.';
    const s = setup({
      threads: [thread('c1', 'continuum', 5, { kind: 'pull_request', finding_type: 'unknown', severity: 'unknown' })],
      comments: [comment(-1e13 - 5, 'c1', root), comment(31, 'c1', 'Thanks', 'dev', '2026-01-11T00:00:00Z')],
    });
    const r = await reparseThreads(s.ctx, { tools: ['continuum'] }, NOW + 300_000);
    expect(body(r)).toMatchObject({ status: 'ok', checked: 1, changed: 1 });
    expect(byId(s.db.rows('threads'), 'c1')).toMatchObject({ finding_type: 'sast', severity: 'critical', kind: 'pull_request' });
    expect(s.gh.calls).toEqual([]);
  });
});
