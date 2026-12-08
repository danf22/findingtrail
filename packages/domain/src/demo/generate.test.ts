import { describe, expect, it } from 'vitest';
import { generateDemoDataset } from './generate';

describe('generateDemoDataset', () => {
  const ds = generateDemoDataset();

  it('es determinista', () => {
    expect(generateDemoDataset()).toEqual(ds);
    expect(generateDemoDataset({ seed: 1 })).not.toEqual(ds);
  });

  it('produce el volumen esperado', () => {
    expect(ds.repos).toHaveLength(4);
    expect(ds.pullRequests).toHaveLength(40);
    expect(ds.threads.length).toBeGreaterThanOrEqual(150);
    expect(ds.threads.length).toBeLessThanOrEqual(250);
    expect(ds.appConfig.demoMode).toBe(true);
  });

  it('cubre tipos, severidades y estados', () => {
    expect(new Set(ds.threads.map((t) => t.findingType))).toEqual(
      new Set(['secretos', 'sast', 'dependencias', 'iac', 'licencias']),
    );
    expect(new Set(ds.threads.map((t) => t.severity))).toEqual(
      new Set(['critica', 'alta', 'media', 'baja']),
    );
    expect(ds.threads.some((t) => t.firstDevReplyAt)).toBe(true);
    expect(ds.threads.some((t) => !t.firstDevReplyAt)).toBe(true);
    expect(ds.threads.some((t) => t.resolvedByKind === 'aikido')).toBe(true);
    expect(ds.threads.some((t) => t.resolvedByKind === 'persona')).toBe(true);
    expect(ds.threads.some((t) => !t.resolved)).toBe(true);
    expect(ds.pullRequests.some((p) => p.mergedWithOpenFinding)).toBe(true);
  });

  it('es consistente', () => {
    for (const t of ds.threads) {
      expect(t.resolved).toBe(t.resolvedBy !== null && t.resolvedAt !== null);
      expect(ds.pullRequests.some((p) => p.repo === t.repo && p.number === t.prNumber)).toBe(true);
    }
    for (const p of ds.pullRequests) {
      if (p.mergedWithOpenFinding) expect(p.mergedAt).not.toBeNull();
    }
    expect(JSON.stringify(ds)).not.toMatch(/desconocido/);
  });
});
