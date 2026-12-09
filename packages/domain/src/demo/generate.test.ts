import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { generateDemoDataset } from './generate';

describe('generateDemoDataset', () => {
  const ds = generateDemoDataset();

  it('is deterministic', () => {
    expect(generateDemoDataset()).toEqual(ds);
    expect(generateDemoDataset({ seed: 1 })).not.toEqual(ds);
  });

  it('produces the expected volume', () => {
    expect(ds.repos).toHaveLength(4);
    expect(ds.pullRequests).toHaveLength(40);
    expect(ds.threads.length).toBeGreaterThanOrEqual(150);
    expect(ds.threads.length).toBeLessThanOrEqual(250);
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
    // Dependabot comments carry no severity, so only that tool may be unknown.
    expect(JSON.stringify(ds.threads.filter((t) => t.tool !== 'dependabot'))).not.toMatch(/unknown/);
  });
  it('has threads for every tool, with a distinct id per (PR, tool) conversation', () => {
    expect(new Set(ds.threads.map((t) => t.tool))).toEqual(new Set(['aikido', 'snyk', 'wiz', 'sonarqube', 'dependabot']));
    expect(ds.appConfig.tools.map((t) => t.id)).toEqual(['aikido', 'snyk', 'wiz', 'sonarqube', 'dependabot']);
    expect(new Set(ds.threads.map((t) => t.id)).size).toBe(ds.threads.length);
    expect(new Set(ds.comments.map((c) => c.githubId)).size).toBe(ds.comments.length);
    const other = ds.threads.filter((t) => t.tool !== 'aikido');
    expect(other.length).toBe(25);
    expect(other.filter((t) => t.kind === 'conversation').every((t) => !t.id.endsWith(':conversation') && t.id.includes(`:conversation:${t.tool}`))).toBe(true);
  });
  it('keeps the Aikido portion identical to the original generation', () => {
    const aikido = ds.threads.filter((t) => t.tool === 'aikido');
    expect(aikido).toHaveLength(198);
    expect(ds.comments.filter((c) => aikido.some((t) => t.id === c.threadId))).toHaveLength(428);
    const stripped = aikido.map(({ tool: _tool, ...rest }) => rest);
    const hash = createHash('sha256').update(JSON.stringify(stripped)).digest('hex');
    expect(hash).toBe('72fe1e4bd3120b2ba5066f6ab6e926f73b5f3b3afb5c0fa0463dd86163f71957');
  });
});
