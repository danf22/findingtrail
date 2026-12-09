import { describe, expect, it } from 'vitest';
import { CHAT_TOOL_NAMES } from './types';
import { CHAT_TOOL_SPECS, MAX_SEARCH_LIMIT, parseToolInput } from './tools';

describe('CHAT_TOOL_SPECS', () => {
  it('has one spec per tool name with a JSON schema', () => {
    expect(CHAT_TOOL_SPECS.map((s) => s.toolSpec.name)).toEqual([...CHAT_TOOL_NAMES]);
    for (const s of CHAT_TOOL_SPECS) expect(s.toolSpec.inputSchema.json.type).toBe('object');
  });
});

describe('parseToolInput', () => {
  it('rejects an unknown tool', () => {
    expect(parseToolInput('drop_tables', {})).toEqual({ ok: false, message: 'unknown tool' });
  });
  it('rejects a bad severity, bad date and bad enum', () => {
    expect(parseToolInput('search_threads', { filters: { severity: 'urgent' } }).ok).toBe(false);
    expect(parseToolInput('get_metrics_summary', { filters: { from: '2026-13-40' } }).ok).toBe(false);
    expect(parseToolInput('get_metrics_summary', { filters: { from: '2026-03-01', to: '2026-01-01' } }).ok).toBe(false);
    expect(parseToolInput('get_app_help', { topic: 'secrets' }).ok).toBe(false);
    expect(parseToolInput('get_developer_tracking', { sort: 'password' }).ok).toBe(false);
  });
  it('rejects extra keys at the top level and inside filters', () => {
    expect(parseToolInput('search_threads', { query: 'x' }).ok).toBe(false);
    expect(parseToolInput('search_threads', { filters: { findingsOnly: false } }).ok).toBe(false);
    expect(parseToolInput('get_latest_insights', { x: 1 }).ok).toBe(false);
  });
  it('rejects non-object input and wrong types', () => {
    expect(parseToolInput('search_threads', 'x').ok).toBe(false);
    expect(parseToolInput('search_threads', [1]).ok).toBe(false);
    expect(parseToolInput('search_threads', { filters: { resolved: 'yes' } }).ok).toBe(false);
    expect(parseToolInput('search_threads', { filters: { pr: 1.5 } }).ok).toBe(false);
    expect(parseToolInput('get_thread', {}).ok).toBe(false);
  });
  it('clamps limits and applies defaults', () => {
    const r = parseToolInput('search_threads', { limit: 9999 });
    expect(r.ok && r.input.name === 'search_threads' && r.input.limit).toBe(MAX_SEARCH_LIMIT);
    const d = parseToolInput('search_threads', {});
    expect(d.ok && d.input.name === 'search_threads' && [d.input.limit, d.input.sort]).toEqual([10, 'newest']);
    const low = parseToolInput('get_developer_tracking', { limit: -3 });
    expect(low.ok && low.input.name === 'get_developer_tracking' && low.input.limit).toBe(1);
  });
  it('accepts valid filters', () => {
    const r = parseToolInput('search_threads', { filters: { severity: 'critical', resolved: false, from: '2026-01-01', classification: 'fixed', pr: 3 } });
    expect(r).toMatchObject({ ok: true, input: { filters: { severity: 'critical', resolved: false, from: '2026-01-01', classification: 'fixed', pr: 3 } } });
  });
  it('requires threadId for thread links', () => {
    expect(parseToolInput('make_app_link', { page: 'thread' }).ok).toBe(false);
    expect(parseToolInput('make_app_link', { page: 'thread', threadId: 'a/b#1:t' }).ok).toBe(true);
    expect(parseToolInput('make_app_link', { page: 'evil' }).ok).toBe(false);
  });
});

describe('propose_dashboard', () => {
  const widgets = [{ id: 'open-crit', type: 'kpi', metric: 'open', filters: { severity: 'critical' } }, { id: 'trend', type: 'trend', weeks: 8 }];
  it('is the last tool and its schema is built lazily from the dashboard module', () => {
    const last = CHAT_TOOL_SPECS[CHAT_TOOL_SPECS.length - 1].toolSpec;
    expect(last.name).toBe('propose_dashboard');
    expect(last.inputSchema.json).toMatchObject({ type: 'object', required: ['title', 'widgets'], additionalProperties: false });
    expect(JSON.stringify(CHAT_TOOL_SPECS)).toContain('"widgets"');
  });
  it('accepts a valid proposal', () => {
    const r = parseToolInput('propose_dashboard', { title: 'Risk', widgets });
    expect(r.ok && r.input.name === 'propose_dashboard' && r.input.draft.spec.widgets).toHaveLength(2);
  });
  it.each([
    ['unknown widget type', { title: 'x', widgets: [{ id: 'a', type: 'sql' }] }],
    ['unknown option', { title: 'x', widgets: [{ id: 'a', type: 'trend', limit: 3 }] }],
    ['bad filters', { title: 'x', widgets: [{ id: 'a', type: 'kpi', metric: 'open', filters: { severity: 'urgent' } }] }],
    ['13 widgets', { title: 'x', widgets: Array.from({ length: 13 }, (_, i) => ({ id: `w${i}`, type: 'backlog_age' })) }],
    ['extra top-level field', { title: 'x', widgets, query: 'select 1' }],
  ])('rejects %s with a short message', (_n, input) => {
    const r = parseToolInput('propose_dashboard', input);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message.length).toBeLessThan(200);
  });
});
