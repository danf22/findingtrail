import { describe, expect, it } from 'vitest';
import { MAX_SPEC_CHARS, WIDGET_TYPES, type DashboardSpec } from './spec';
import { dashboardToolInputSchema, describeDashboard } from './spec';
import { parseDashboardDraft, parseDashboardSpec, parseDashboardToolInput } from './validate';

const all = [
  { id: 'k1', type: 'kpi', metric: 'open' },
  { id: 'b1', type: 'breakdown', by: 'severity' },
  { id: 't1', type: 'trend' },
  { id: 'tt1', type: 'top_table', by: 'repo' },
  { id: 'ba1', type: 'backlog_age', title: 'Backlog' },
  { id: 'fp1', type: 'false_positive_rate', filters: { tool: 'aikido' } },
  { id: 'rt1', type: 'response_time', metric: 'resolution', group_by: 'tool' },
  { id: 'mo1', type: 'merged_open' },
  { id: 'fc1', type: 'false_positive_cost' },
];
const spec = (widgets: unknown[]) => ({ version: 1, widgets });
const fails = (raw: unknown, re: RegExp) => {
  const r = parseDashboardSpec(raw);
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.message).toMatch(re);
};

describe('parseDashboardSpec', () => {
  it('accepts every widget type and applies defaults', () => {
    const r = parseDashboardSpec(spec(all));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.spec.widgets.map((w) => w.type)).toEqual([...WIDGET_TYPES]);
    expect(r.spec.widgets[1]).toMatchObject({ by: 'severity', limit: 8, filters: {} });
    expect(r.spec.widgets[2]).toMatchObject({ weeks: 12 });
    expect(r.spec.widgets[3]).toMatchObject({ limit: 5 });
    expect(r.spec.widgets[7]).toMatchObject({ limit: 5 });
    expect(r.spec.widgets[5].filters).toEqual({ tool: 'aikido' });
  });
  it('rejects unknown widget type, keys and foreign options', () => {
    fails(spec([{ id: 'a', type: 'pie' }]), /type must be one of/);
    fails({ ...spec(all), extra: 1 }, /unknown field "extra"/);
    fails(spec([{ id: 'a', type: 'kpi', metric: 'open', font: 'serif' }]), /unknown field "font"/);
    fails(spec([{ id: 'a', type: 'kpi', metric: 'open', color: 'pink' }]), /color must be one of/);
    fails(spec([{ id: 'a', type: 'kpi', metric: 'open', weeks: 4 }]), /unknown field "weeks"/);
    fails(spec([{ id: 'a', type: 'trend', limit: 3 }]), /unknown field "limit"/);
  });
  it('rejects bad enums, missing required options and out-of-range numbers', () => {
    fails(spec([{ id: 'a', type: 'kpi', metric: 'nope' }]), /metric must be one of/);
    fails(spec([{ id: 'a', type: 'kpi' }]), /metric must be one of/);
    fails(spec([{ id: 'a', type: 'breakdown', by: 'severity', limit: 16 }]), /limit must be an integer from 1 to 15/);
    fails(spec([{ id: 'a', type: 'breakdown', by: 'severity', limit: 2.5 }]), /integer/);
    fails(spec([{ id: 'a', type: 'trend', weeks: 3 }]), /weeks must be an integer from 4 to 52/);
    fails(spec([{ id: 'a', type: 'top_table', by: 'tool' }]), /by must be one of repo, developer/);
    fails(spec([{ id: 'a', type: 'merged_open', limit: 11 }]), /limit/);
    fails(spec([{ id: 'a', type: 'response_time', metric: 'resolution' }]), /group_by/);
  });
  it('rejects invalid filters', () => {
    const w = (filters: unknown) => spec([{ id: 'a', type: 'trend', filters }]);
    fails(w({ from: '2025-13-40' }), /YYYY-MM-DD/);
    fails(w({ from: '2025-02-01', to: '2025-01-01' }), /from must not be after to/);
    fails(w({ bogus: 1 }), /unknown field "bogus"/);
    fails(w({ findingsOnly: true }), /unknown field "findingsOnly"/);
    fails(w('x'), /filters must be an object/);
  });
  it('rejects bad structure, counts and ids', () => {
    fails(null, /spec must be an object/);
    fails({ version: 2, widgets: all }, /version/);
    fails(spec([]), /non-empty/);
    fails(spec(Array.from({ length: 13 }, (_, i) => ({ id: `t${i}`, type: 'trend' }))), /at most 12/);
    fails(spec([{ id: 'a', type: 'trend' }, { id: 'a', type: 'trend' }]), /duplicate widget id/);
    fails(spec([{ id: 'A_b', type: 'trend' }]), /id must match/);
    fails(spec([{ id: 'x'.repeat(25), type: 'trend' }]), /id must match/);
    fails(spec(['x']), /must be an object/);
  });
  it('rejects bad widget titles', () => {
    fails(spec([{ id: 'a', type: 'trend', title: '' }]), /title must be 1-80/);
    fails(spec([{ id: 'a', type: 'trend', title: 'x'.repeat(81) }]), /title must be 1-80/);
    fails(spec([{ id: 'a', type: 'trend', title: 'a\nb' }]), /control characters/);
  });
  it('rejects an oversize spec', () => {
    const filters = { text: 'x'.repeat(200) };
    const widgets = Array.from({ length: 12 }, (_, i) => ({ id: `w${i}`, type: 'trend', filters: { ...filters, repo: 'r'.repeat(200), type: 't'.repeat(200), prAuthor: 'p'.repeat(200), devResponder: 'd'.repeat(200), tool: 'q'.repeat(200), pr: 1, from: '2025-01-01', to: '2025-12-31' }, title: 'y'.repeat(80) }));
    expect(JSON.stringify(widgets).length).toBeGreaterThan(MAX_SPEC_CHARS);
    fails(spec(widgets), /larger than 16384/);
  });
});

describe('parseDashboardDraft', () => {
  const ok = { title: ' My board ', spec: spec(all) };
  it('accepts and trims the title', () => {
    const r = parseDashboardDraft(ok);
    expect(r.ok && r.draft.title).toBe('My board');
  });
  it('rejects bad titles and extra keys', () => {
    expect(parseDashboardDraft({ ...ok, title: '' }).ok).toBe(false);
    expect(parseDashboardDraft({ ...ok, title: 'x'.repeat(81) }).ok).toBe(false);
    expect(parseDashboardDraft({ ...ok, title: 'a\u0000b' }).ok).toBe(false);
    expect(parseDashboardDraft({ ...ok, id: 'x' }).ok).toBe(false);
    expect(parseDashboardDraft('x').ok).toBe(false);
  });
});

describe('tool helpers', () => {
  it('parseDashboardToolInput wraps flat input', () => {
    const r = parseDashboardToolInput({ title: 'T', widgets: all });
    expect(r.ok && (r.draft.spec as DashboardSpec).version).toBe(1);
    expect(parseDashboardToolInput({ title: 'T', widgets: all, extra: 1 }).ok).toBe(false);
    expect(parseDashboardToolInput(undefined).ok).toBe(false);
  });
  it('schema is strict and describeDashboard is short text', () => {
    const s = dashboardToolInputSchema() as { additionalProperties: boolean; required: string[] };
    expect(s.additionalProperties).toBe(false);
    expect(s.required).toEqual(['title', 'widgets']);
    const r = parseDashboardToolInput({ title: 'T', widgets: all });
    if (r.ok) expect(describeDashboard(r.draft)).toContain('k1 (kpi)');
  });
});
