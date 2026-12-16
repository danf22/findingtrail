import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { generateDemoDataset } from './generate';
import { repoHost } from '../query/types';

describe('generateDemoDataset', () => {
  const ds = generateDemoDataset();

  it('is deterministic', () => {
    expect(generateDemoDataset()).toEqual(ds);
    expect(generateDemoDataset({ seed: 1 })).not.toEqual(ds);
  });

  it('produces the expected volume', () => {
    expect(ds.repos).toHaveLength(6);
    expect(ds.pullRequests).toHaveLength(88);
    expect(ds.threads.length).toBeGreaterThanOrEqual(150);
    expect(ds.threads.length).toBeLessThanOrEqual(700);
    expect(ds.appConfig.demoMode).toBe(true);
  });

  it('covers types, severities and states', () => {
    expect(new Set(ds.threads.filter((t) => t.tool === 'aikido').map((t) => t.findingType))).toEqual(
      new Set(['secrets', 'sast', 'dependencies', 'iac', 'licenses']),
    );
    const all = new Set(ds.threads.map((t) => t.findingType));
    for (const type of ['dependencies', 'iac', 'licenses', 'sast', 'scan_passed']) expect(all.has(type)).toBe(true);
    expect(new Set(ds.threads.filter((t) => t.tool === 'aikido').map((t) => t.severity))).toEqual(
      new Set(['critical', 'high', 'medium', 'low']),
    );
    expect(ds.threads.some((t) => t.firstDevReplyAt)).toBe(true);
    expect(ds.threads.some((t) => !t.firstDevReplyAt)).toBe(true);
    expect(ds.threads.some((t) => t.resolvedByKind === 'aikido')).toBe(true);
    expect(ds.threads.some((t) => t.resolvedByKind === 'person')).toBe(true);
    expect(ds.threads.some((t) => !t.resolved)).toBe(true);
    expect(ds.pullRequests.some((p) => p.mergedWithOpenFinding)).toBe(true);
  });

  it('is consistent', () => {
    for (const t of ds.threads) {
      expect(t.resolved).toBe(t.resolvedBy !== null && t.resolvedAt !== null);
      expect(ds.pullRequests.some((p) => p.repo === t.repo && p.number === t.prNumber)).toBe(true);
    }
    for (const p of ds.pullRequests) {
      if (p.mergedWithOpenFinding) expect(p.mergedAt).not.toBeNull();
    }
    // Every demo thread has a type and severity, Dependabot included.
    expect(JSON.stringify(ds.threads)).not.toMatch(/unknown/);
  });
  it('has threads for every tool, with a distinct id per (PR, tool) conversation', () => {
    expect(new Set(ds.threads.map((t) => t.tool))).toEqual(new Set(['aikido', 'snyk', 'wiz', 'sonarqube', 'dependabot', 'continuum']));
    expect(ds.appConfig.tools.map((t) => t.id)).toEqual(['aikido', 'snyk', 'wiz', 'sonarqube', 'dependabot', 'continuum']);
    expect(new Set(ds.threads.map((t) => t.id)).size).toBe(ds.threads.length);
    expect(new Set(ds.comments.map((c) => c.githubId)).size).toBe(ds.comments.length);
    const other = ds.threads.filter((t) => t.tool !== 'aikido' && repoHost(t.repo) === 'github');
    expect(other.length).toBe(230);
    expect(other.filter((t) => t.kind === 'conversation').every((t) => !t.id.endsWith(':conversation') && t.id.includes(`:conversation:${t.tool}`))).toBe(true);
  });
  it('adds 40 Continuum pull-request threads: 25 open, 10 merged and resolved by a person, 5 closed', () => {
    const cont = ds.threads.filter((t) => t.tool === 'continuum');
    expect(cont).toHaveLength(40);
    expect(cont.every((t) => t.kind === 'pull_request' && t.findingType === 'sast' && t.severity !== 'unknown')).toBe(true);
    const state = (t: (typeof cont)[number]) => ds.pullRequests.find((p) => p.repo === t.repo && p.number === t.prNumber)!;
    expect(cont.every((t) => state(t).author === 'aws-continuum[bot]' && t.prNumber >= 900)).toBe(true);
    expect(cont.filter((t) => state(t).state === 'open')).toHaveLength(25);
    expect(cont.filter((t) => state(t).state === 'closed')).toHaveLength(5);
    const merged = cont.filter((t) => state(t).state === 'merged');
    expect(merged).toHaveLength(10);
    for (const t of merged) {
      expect(t.resolved).toBe(true);
      expect(t.resolvedByKind).toBe('person');
      expect(t.resolvedAt).toBe(state(t).mergedAt);
    }
    expect(cont.some((t) => t.firstDevReplyAt)).toBe(true);
  });
  it('adds 19 synthetic GitLab threads in 2 projects, with bot logins the default tools match', () => {
    const gl = ds.threads.filter((t) => repoHost(t.repo) === 'gitlab');
    expect(gl).toHaveLength(19);
    expect(new Set(gl.map((t) => t.repo))).toEqual(new Set(['gitlab.com/demo-group/payments-service', 'gitlab.com/demo-group/web-frontend']));
    expect(ds.repos.map((r) => r.fullName)).toEqual(expect.arrayContaining([...new Set(gl.map((t) => t.repo))]));
    expect(ds.appConfig.repos).toEqual(expect.arrayContaining([...new Set(gl.map((t) => t.repo))]));
    expect(new Set(gl.map((t) => t.tool))).toEqual(new Set(['aikido', 'snyk', 'sonarqube']));
    expect(new Set(gl.filter((t) => t.tool === 'aikido').map((t) => t.severity)).size).toBeGreaterThanOrEqual(3);
    expect(gl.some((t) => t.resolved)).toBe(true);
    expect(gl.some((t) => !t.resolved)).toBe(true);
    expect(gl.some((t) => t.firstDevReplyAt)).toBe(true);
    const gitlabPrs = ds.pullRequests.filter((p) => repoHost(p.repo) === 'gitlab');
    expect(gitlabPrs).toHaveLength(8);
    expect(gitlabPrs.every((p) => p.url.startsWith('https://gitlab.example/'))).toBe(true);
  });
  it('keeps the Aikido portion of the GitHub repositories identical to the original generation', () => {
    const aikido = ds.threads.filter((t) => t.tool === 'aikido' && repoHost(t.repo) === 'github');
    expect(aikido).toHaveLength(198);
    expect(ds.comments.filter((c) => aikido.some((t) => t.id === c.threadId))).toHaveLength(428);
    const stripped = aikido.map(({ tool: _tool, ...rest }) => rest);
    const hash = createHash('sha256').update(JSON.stringify(stripped)).digest('hex');
    expect(hash).toBe('72fe1e4bd3120b2ba5066f6ab6e926f73b5f3b3afb5c0fa0463dd86163f71957');
  });
});
