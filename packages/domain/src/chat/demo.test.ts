import { describe, expect, it } from 'vitest';
import { datasetToRows } from '../demo/rows';
import { generateDemoDataset } from '../demo/generate';
import { isSafeAppHref } from './help';
import { demoChatReply } from './demo';
import { STARTER_QUESTIONS } from './suggestions';

const rows = datasetToRows(generateDemoDataset());
const now = new Date('2026-01-10T00:00:00Z');

describe('demoChatReply', () => {
  it('answers every starter question from tool results', () => {
    for (const q of STARTER_QUESTIONS) {
      const r = demoChatReply(q, rows, now);
      expect(r.tools.length, q).toBeGreaterThan(0);
      expect(r.answer.length, q).toBeGreaterThan(20);
      expect(r.answer, q).not.toContain('sample mode');
    }
  });
  it('is deterministic', () => {
    const q = 'Which critical findings were merged and are still unresolved?';
    expect(demoChatReply(q, rows, now)).toEqual(demoChatReply(q, rows, now));
  });
  it('uses the executor numbers for the merged critical question', () => {
    const r = demoChatReply('Which critical findings were merged and are still unresolved?', rows, now);
    expect(r.tools).toEqual(['search_threads']);
    expect(r.answer).toMatch(/^\d+ critical findings were merged/);
  });
  it('only links to safe hrefs', () => {
    for (const q of STARTER_QUESTIONS) {
      for (const m of demoChatReply(q, rows, now).answer.matchAll(/\]\(([^)]+)\)/g)) expect(isSafeAppHref(m[1]), m[1]).toBe(true);
    }
  });
  it('lists what it can answer for unknown questions', () => {
    const r = demoChatReply('zzz qqq', rows, now);
    expect(r.tools).toEqual([]);
    expect(r.answer).toContain('sample mode');
  });
});

describe('demoChatReply dashboards', () => {
  it('proposes a deterministic sample dashboard', () => {
    const r = demoChatReply('Build me a dashboard of open critical findings', rows, now);
    expect(r.tools).toContain('propose_dashboard');
    expect(r.dashboard?.spec.widgets.map((w) => w.type)).toEqual(['kpi', 'trend', 'false_positive_rate', 'backlog_age']);
    expect(r.answer).toMatch(/not saved/);
    expect(demoChatReply('Build me a dashboard of open critical findings', rows, now)).toEqual(r);
  });
  it('refines the previous draft deterministically', () => {
    const first = demoChatReply('make a dashboard', rows, now).dashboard!;
    const noTable = demoChatReply('remove the table', rows, now, first).dashboard!;
    expect(noTable.spec.widgets.map((w) => w.type)).toEqual(['kpi', 'trend', 'false_positive_rate']);
    const withTrend = demoChatReply('add a weekly trend', rows, now, { ...first, spec: { ...first.spec, widgets: first.spec.widgets.filter((w) => w.type !== 'trend') } }).dashboard!;
    expect(withTrend.spec.widgets.map((w) => w.type)).toContain('trend');
  });
  it('does not propose a dashboard for other questions', () => {
    expect(demoChatReply('Which repositories carry the most open risk?', rows, now).dashboard).toBeUndefined();
  });
});

describe('demo dashboard builder mode', () => {
  const rows = datasetToRows(generateDemoDataset());
  const now = new Date('2025-01-02T00:00:00Z');
  it('treats a request about a topic as a dashboard request', () => {
    const r = demoChatReply('Compare our scanners: volume, false positives and response time', rows, now, undefined, 'dashboards');
    expect(r.dashboard).toBeDefined();
    expect(r.tools).toContain('propose_dashboard');
  });
  it('answers anything else by saying it only builds dashboards', () => {
    const r = demoChatReply('How do I sign out?', rows, now, undefined, 'dashboards');
    expect(r.dashboard).toBeUndefined();
    expect(r.answer).toMatch(/only build dashboards/);
    expect(r.followUps.length).toBeGreaterThan(0);
  });
});
