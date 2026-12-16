// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../test/setup';
import { applyFilters, buildToolAggregates, type InsightsRun } from '@findingtrail/domain';
import { DataProvider } from '../data/DataProvider';
import { createDemoSource } from '../data/demoSource';
import type { DataSource } from '../data/types';
import { FEW_REPOS, Insights, repoCountsByTool } from './Insights';
import { demoRows, renderApp, setupUi, sourceFromRows } from './testUtils';
setupUi();
afterEach(() => cleanup());
const aggs = buildToolAggregates(demoRows);
const run = (over: Partial<InsightsRun> = {}): InsightsRun => ({
  id: 'r1',
  kind: 'insights',
  trigger: 'manual',
  modelId: 'us.amazon.ergo-1.0',
  status: 'succeeded',
  createdAt: '2026-02-01T10:00:00.000Z',
  finishedAt: null,
  inputTokens: 1200,
  outputTokens: 340,
  latencyMs: 2500,
  errorCode: null,
  filters: {},
  stats: {},
  report: {
    summary: 'Summary <b>bold</b> text',
    tools: [{ tool: 'snyk', effectiveness: 'medium', noise: '<img src=x onerror=alert(1)>', falsePositiveSignals: [], autofixAcceptance: null, strengths: ['fast'], weaknesses: [], recommendations: ['tune'] }],
    comparison: { ranking: [{ tool: 'snyk', rationale: 'best' }], notes: 'notes' },
    recommendations: ['do this'],
    developers: [],
    metrics: [],
  },
  ...over,
});
function renderInsights(source: DataSource, role?: 'admin' | 'viewer', hash = '#/insights') {
  window.location.hash = hash;
  return render(
    <DataProvider source={source}>
      <Insights filters={{}} role={role} />
    </DataProvider>,
  );
}
describe('Insights', () => {
  it('is reachable from the nav in demo mode and shows the live tool table and the sample report', async () => {
    renderApp(createDemoSource(), '#/insights');
    const table = await screen.findByRole('table', { name: 'Tool comparison' });
    expect(within(table).getAllByRole('row')).toHaveLength(aggs.length + 1);
    expect(screen.getByRole('link', { name: 'Insights' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('region', { name: 'AI report' })).toHaveTextContent('Sample data (no model called)');
    expect(screen.queryByRole('button', { name: 'Generate analysis' })).toBeNull();
  });
  it('shows the estimated cost of false positives with the assumptions, and the time lost per tool', async () => {
    const source = createDemoSource();
    await source.admin!.setCostSettings({ minutesPerFalsePositive: 30, hourlyRate: 100, currency: 'USD' });
    renderApp(source, '#/insights');
    const panel = await screen.findByRole('region', { name: 'Cost of false positives' });
    expect(panel).toHaveTextContent('30 min per false positive at $100/h');
    const fp = (await source.listAllThreadRows({ findingsOnly: true, classification: 'false_positive' })).length;
    expect(panel).toHaveTextContent(`${Math.round(fp * 0.5 * 10) / 10} h`);
    expect(panel).toHaveTextContent(`$${(fp * 50).toLocaleString('en-US')}`);
    expect(screen.getByRole('columnheader', { name: 'Time lost' })).toBeInTheDocument();
  });
  it('drill-down links open the explorer with the same count', async () => {
    renderApp(createDemoSource(), '#/insights');
    const table = await screen.findByRole('table', { name: 'Tool comparison' });
    const top = aggs[0];
    const link = within(table).getAllByRole('link')[0];
    expect(link).toHaveTextContent(String(top.threads));
    await userEvent.click(link);
    expect(await screen.findByText(`${top.threads} threads`)).toBeInTheDocument();
    expect(applyFilters(demoRows, { tool: top.tool, findingsOnly: true })).toHaveLength(top.threads);
  });
  it('renders model text as plain text', async () => {
    renderInsights(sourceFromRows(demoRows, { listInsightsRuns: async () => [run()] }));
    const report = await screen.findByRole('region', { name: 'AI report' });
    expect(report).toHaveTextContent('Summary <b>bold</b> text');
    expect(report).toHaveTextContent('<img src=x onerror=alert(1)>');
    expect(report.querySelector('img')).toBeNull();
    expect(report.querySelector('b')).toBeNull();
  });
  it('explains every effectiveness rating, on the badge and in a legend', async () => {
    renderInsights(sourceFromRows(demoRows, { listInsightsRuns: async () => [run()] }));
    const report = await screen.findByRole('region', { name: 'AI report' });
    const badge = within(within(report).getByRole('article', { name: 'Snyk analysis' })).getByText('Medium');
    expect(badge).toHaveAttribute('title', expect.stringMatching(/20-35% false positives/));
    await userEvent.click(within(report).getByText('What the ratings mean'));
    const legend = within(report).getByRole('list', { name: 'Effectiveness ratings' });
    for (const label of ['High', 'Medium', 'Low', 'Insufficient data']) expect(within(legend).getByText(label)).toBeInTheDocument();
  });
  it('says how many repositories each rating is based on and warns when there are few', async () => {
    renderInsights(sourceFromRows(demoRows, { listInsightsRuns: async () => [run()] }));
    const report = await screen.findByRole('region', { name: 'AI report' });
    const card = within(report).getByRole('article', { name: 'Snyk analysis' });
    expect(card).toHaveTextContent(/Based on \d+ repositor(y|ies)\./);
    const counts = repoCountsByTool(demoRows, {});
    expect(card).toHaveTextContent(counts.snyk! < FEW_REPOS ? /read this rating as an example/ : /Based on/);
  });
  it('counts distinct repositories per tool, within the selected repository', () => {
    const rows = [
      { thread: { tool: 'snyk', repo: 'a/x' } },
      { thread: { tool: 'snyk', repo: 'a/x' } },
      { thread: { tool: 'snyk', repo: 'a/y' } },
      { thread: { tool: 'wiz', repo: 'a/y' } },
    ];
    expect(repoCountsByTool(rows, {})).toEqual({ snyk: 2, wiz: 1 });
    expect(repoCountsByTool(rows, { repo: 'a/y' })).toEqual({ snyk: 1, wiz: 1 });
  });
  it('shows the run history with tokens and error codes', async () => {
    const runs = [run({ id: 'f', status: 'failed', errorCode: 'throttled', report: null }), run()];
    renderInsights(sourceFromRows(demoRows, { listInsightsRuns: async () => runs }));
    const history = await screen.findByRole('table', { name: 'Analysis runs' });
    expect(within(history).getByText('throttled')).toBeInTheDocument();
    expect(within(history).getAllByText('1200').length).toBeGreaterThan(0);
    expect(within(history).getAllByText('340').length).toBeGreaterThan(0);
  });
  it('labels guardrail blocks and shows the counts', async () => {
    const runs = [run({ id: 'g', status: 'failed', errorCode: 'guardrail_intervened', report: null, stats: { guardrail: { blockedInput: 2, masked: 1 } } })];
    renderInsights(sourceFromRows(demoRows, { listInsightsRuns: async () => runs }));
    const history = await screen.findByRole('table', { name: 'Analysis runs' });
    expect(within(history).getByText('Blocked by guardrail (2 blocked, 1 masked)')).toBeInTheDocument();
    expect(within(history).queryByText('guardrail_intervened')).toBeNull();
  });
  it('shows an empty AI state without runs', async () => {
    renderInsights(sourceFromRows(demoRows));
    expect(await screen.findByText('No AI analysis yet.')).toBeInTheDocument();
  });
  it('shows an error state when loading fails', async () => {
    renderInsights(sourceFromRows(demoRows, { listAllThreadRows: async () => { throw new Error('x'); } }));
    expect(await screen.findByText('Could not load insights.')).toBeInTheDocument();
  });
  it('hides Generate and Classify from viewers and shows them to admins', async () => {
    const admin = createDemoSource();
    const { unmount } = renderInsights(admin, 'viewer');
    await screen.findByRole('table', { name: 'Tool comparison' });
    expect(screen.queryByRole('button', { name: 'Generate analysis' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Classify replies' })).toBeNull();
    unmount();
    renderInsights(admin, 'admin');
    expect(await screen.findByRole('button', { name: 'Generate analysis' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Classify replies' })).toBeInTheDocument();
  });
  it('admin generates an analysis for the current scope and sees the new run', async () => {
    const source = createDemoSource();
    const spy = vi.spyOn(source.admin!, 'generateInsights');
    renderInsights(source, 'admin');
    const before = (await source.listInsightsRuns()).length;
    await userEvent.click(await screen.findByRole('button', { name: 'Generate analysis' }));
    expect(await screen.findByText('Analysis finished.')).toBeInTheDocument();
    expect(spy).toHaveBeenCalledWith({});
    await waitFor(async () => expect((await source.listInsightsRuns()).length).toBe(before + 1));
  });
  it('shows the fixed error message when generation fails', async () => {
    const source = sourceFromRows(demoRows, {
      admin: { generateInsights: vi.fn(async () => { throw new Error('The model is busy. Try again shortly.'); }) } as never,
    });
    renderInsights(source, 'admin');
    await userEvent.click(await screen.findByRole('button', { name: 'Generate analysis' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The model is busy. Try again shortly.');
  });
});
