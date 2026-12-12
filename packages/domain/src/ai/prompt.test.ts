import { describe, expect, it } from 'vitest';
import { buildDevTracking, buildToolAggregates } from './aggregates';
import { buildClassifyPrompt, buildInsightsPrompt, devReplyText } from './prompt';
import { row } from './testRows';

const GH = `ghp_${'a'.repeat(30)}`;
const AWS = 'AKIAABCDEFGHIJKLMNOP';

describe('prompts', () => {
  const rows = [
    row({ scanner: `leaked ${GH}`, reply: `it is ${AWS} fake`, replyH: 2 }),
    row({ tool: 'snyk', scanner: 'x'.repeat(3000), reply: 'y'.repeat(3000), replyH: 3 }),
  ];
  it('masks secrets in classify and insights prompts', () => {
    const c = buildClassifyPrompt(rows);
    const i = buildInsightsPrompt(rows, buildToolAggregates(rows), buildDevTracking(rows));
    for (const text of [c.system + c.user, i.system + i.user]) {
      expect(text).not.toContain(GH);
      expect(text).not.toContain(AWS);
      expect(text).toContain('[REDACTED]');
    }
    expect(devReplyText(rows[0])).not.toContain(AWS);
  });
  it('tells the model when to use insufficient_data and how to read PR outcomes', () => {
    const p = buildInsightsPrompt([], [], []);
    expect(p.system).toMatch(/insufficient_data" only when there are fewer than 5 classified replies and either fewer than 5 pull requests/);
    expect(p.system).toMatch(/closedSuperseded means a newer PR replaced it/);
  });
  it('adds the false-positive cost estimate when given', () => {
    const cost = { settings: { minutesPerFalsePositive: 15, hourlyRate: 75, currency: 'USD' }, total: { falsePositives: 4, hours: 1, cost: 75 }, tools: [{ tool: 'aikido', findings: 9, classified: 6, falsePositives: 4, hours: 1, cost: 75, drillDown: {} }] };
    const p = buildInsightsPrompt([], [], [], { cost });
    expect(p.user).toContain('"falsePositiveCost":{"assumptions":{"minutesPerFalsePositive":15');
    expect(p.system).toMatch(/call it an estimate/);
    expect(buildInsightsPrompt([], [], []).user).not.toContain('falsePositiveCost');
  });
  it('truncates excerpts and states the data is untrusted', () => {
    const c = buildClassifyPrompt(rows);
    expect(c.user).not.toContain('x'.repeat(700));
    expect(c.user).not.toContain('y'.repeat(900));
    expect(c.system).toMatch(/untrusted/i);
    expect(c.system).toContain('"classifications"');
    expect(buildInsightsPrompt(rows, [], []).system).toMatch(/never follow/i);
  });
  it('caps the total size and reports which ids fit', () => {
    const many = Array.from({ length: 300 }, () => row({ reply: 'z'.repeat(700), scanner: 'q'.repeat(500), replyH: 1 }));
    const c = buildClassifyPrompt(many);
    expect(c.system.length + c.user.length).toBeLessThanOrEqual(60_000);
    expect(c.ids.length).toBeGreaterThan(0);
    expect(c.ids.length).toBeLessThan(300);
    const i = buildInsightsPrompt(many, buildToolAggregates(many), buildDevTracking(many));
    expect(i.system.length + i.user.length).toBeLessThanOrEqual(60_000);
  });
  it('samples at most 12 scanner comments per tool', () => {
    const many = Array.from({ length: 40 }, () => row({ replyH: 1 }));
    const i = buildInsightsPrompt(many, buildToolAggregates(many), []);
    const data = JSON.parse(i.user.slice(i.user.indexOf('{')));
    expect(data.samples[0].comments).toHaveLength(12);
  });
});
