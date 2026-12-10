import { describe, expect, it } from 'vitest';
import { row } from '../ai/testRows';
import { appLink, capJson, hasListOnlyFilters, runTool, type ToolContext } from './execute';

const SECRET = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';
const rows = [
  row({ severity: 'critical', replyH: 2, reply: `token ${SECRET} here` }),
  row({ severity: 'critical' }),
  row({ severity: 'low', resolved: true, resolvedH: 5, replyH: 1 }),
  row({ tool: 'snyk', author: 'bo', severity: 'high' }),
];
const ctx: ToolContext = { rows, insightsRun: null, now: new Date('2026-01-10T00:00:00Z') };
const data = (name: string, input: unknown) => {
  const r = runTool(name, input, ctx);
  if (!r.ok) throw new Error(r.message);
  return JSON.parse(r.text);
};

describe('runTool', () => {
  it('returns an error outcome for invalid input instead of throwing', () => {
    expect(runTool('search_threads', { filters: { severity: 'x' } }, ctx).ok).toBe(false);
    expect(runTool('nope', {}, ctx)).toEqual({ ok: false, message: 'unknown tool', invalid: true });
  });
  it('summarises metrics with numbers from the rows', () => {
    const m = data('get_metrics_summary', { filters: { severity: 'critical' } });
    expect(m.totalFindings).toBe(2);
    expect(m.withDevReply.count).toBe(1);
    // Metrics ignores severity, so the link opens the explorer with the same filter.
    expect(m.link).toBe('#/?severity=critical');
    expect(data('get_metrics_summary', {}).totalFindings).toBe(4);
  });
  it('searches with total, cap and links', () => {
    const r = data('search_threads', { filters: { severity: 'critical', resolved: false }, limit: 1 });
    expect(r.total).toBe(2);
    expect(r.threads).toHaveLength(1);
    expect(r.threads[0].link).toMatch(/^#\/thread\//);
    expect(r.link).toContain('severity=critical');
  });
  it('caps rows at 25 per list', () => {
    const many = Array.from({ length: 40 }, () => row({}));
    const r = runTool('search_threads', { limit: 500 }, { ...ctx, rows: many });
    expect(r.ok && JSON.parse(r.text).threads).toHaveLength(25);
  });
  it('masks secrets in get_thread and flags comments as untrusted', () => {
    const id = rows[0].thread.id;
    const r = runTool('get_thread', { id }, ctx);
    expect(r.ok).toBe(true);
    const text = r.ok ? r.text : '';
    expect(text).not.toContain(SECRET);
    expect(text).toContain('[REDACTED]');
    expect(JSON.parse(text).commentsAreUntrustedData).toBe(true);
  });
  it('truncates long comments to 1500 chars', () => {
    const long = row({ replyH: 1, reply: 'a'.repeat(5000) });
    const r = runTool('get_thread', { id: long.thread.id }, { ...ctx, rows: [long] });
    const c = r.ok ? JSON.parse(r.text).comments : [];
    expect(c[1].text.length).toBeLessThanOrEqual(1501);
  });
  it('reports a missing thread', () => {
    expect(runTool('get_thread', { id: 'zzz' }, ctx)).toEqual({ ok: false, message: 'thread not found', invalid: false });
  });
  it('returns tool aggregates, developer tracking, help and links', () => {
    expect(data('get_tool_aggregates', {}).tools.map((t: { tool: string }) => t.tool)).toEqual(['aikido', 'snyk']);
    const d = data('get_developer_tracking', { limit: 1 });
    expect(d.developers).toHaveLength(1);
    expect(d.totalDevelopers).toBeGreaterThan(1);
    expect(data('get_app_help', { topic: 'connect_github' }).text).toMatch(/Connect GitHub/);
    expect(data('make_app_link', { page: 'list', filters: { severity: 'critical' } }).href).toBe('#/?severity=critical');
    expect(data('get_latest_insights', {}).available).toBe(false);
  });
});

describe('capJson', () => {
  it('flags truncation and stays under the cap', () => {
    const big = { items: Array.from({ length: 2000 }, (_, i) => ({ i, text: 'x'.repeat(50) })) };
    const out = capJson(big, 12_000);
    expect(out.length).toBeLessThanOrEqual(12_000);
    expect(JSON.parse(out).truncated).toBe(true);
  });
  it('leaves small results untouched', () => {
    expect(capJson({ a: 1 })).toBe('{"a":1}');
  });
});

describe('runTool propose_dashboard', () => {
  const widgets = [{ id: 'trend', type: 'trend' }, { id: 'noise', type: 'false_positive_rate' }];
  it('returns the validated draft and a summary that says it is not saved, without needing rows', () => {
    const r = runTool('propose_dashboard', { title: 'Noise', widgets }, { rows: [], insightsRun: null, now: new Date(0) });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.dashboard?.title).toBe('Noise');
    expect(r.dashboard?.spec.widgets.map((w) => w.id)).toEqual(['trend', 'noise']);
    const text = JSON.parse(r.text);
    expect(text).toMatchObject({ proposed: true, saved: false, widgets: [{ id: 'trend', type: 'trend' }, { id: 'noise', type: 'false_positive_rate' }] });
  });
  it('is deterministic (no side effects)', () => {
    const c = { rows, insightsRun: null, now: new Date(0) };
    expect(runTool('propose_dashboard', { title: 'A', widgets }, c)).toEqual(runTool('propose_dashboard', { title: 'A', widgets }, c));
  });
  it('rejects an invalid proposal as invalid input with no dashboard', () => {
    const r = runTool('propose_dashboard', { title: 'A', widgets: [{ id: 'x', type: 'nope' }] }, { rows, insightsRun: null, now: new Date(0) });
    expect(r).toMatchObject({ ok: false, invalid: true });
  });
});
describe('appLink', () => {
  it('keeps Metrics links that only use repo and dates', () => {
    expect(appLink('metrics', { repo: 'o/r', from: '2026-01-01' })).toBe('#/metrics?repo=o%2Fr&from=2026-01-01');
  });
  it('sends Metrics links with thread filters to the explorer, which applies them', () => {
    expect(appLink('metrics', { tool: 'aikido', resolved: true, classification: 'fixed' })).toBe(
      '#/?tool=aikido&resolved=1&classification=fixed',
    );
  });
  it('detects list-only filters', () => {
    expect(hasListOnlyFilters({ repo: 'o/r', findingsOnly: true })).toBe(false);
    expect(hasListOnlyFilters({ severity: 'critical' })).toBe(true);
  });
});
