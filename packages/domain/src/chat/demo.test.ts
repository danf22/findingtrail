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
