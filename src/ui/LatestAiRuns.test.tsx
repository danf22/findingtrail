// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import '../test/setup';
import type { InsightsRun } from '@findingtrail/domain';
import { LatestAiRuns, latestRun, runOutcome } from './LatestAiRuns';

const run = (over: Partial<InsightsRun>): InsightsRun => ({
  id: Math.random().toString(36), kind: 'insights', trigger: 'manual', modelId: 'us.amazon.ergo-1.0', status: 'succeeded',
  createdAt: '2026-01-01T00:00:00Z', finishedAt: null, inputTokens: null, outputTokens: null, latencyMs: null, errorCode: null,
  filters: {}, report: null, stats: {}, ...over,
});
afterEach(() => cleanup());

describe('LatestAiRuns', () => {
  it('picks the newest run of each kind', () => {
    const runs = [run({ id: 'old', createdAt: '2026-01-01T00:00:00Z' }), run({ id: 'new', createdAt: '2026-01-03T00:00:00Z' }), run({ id: 'c', kind: 'classify' })];
    expect(latestRun(runs, 'insights')!.id).toBe('new');
    expect(latestRun(runs, 'classify')!.id).toBe('c');
    expect(latestRun(runs, 'test')).toBeNull();
  });
  it('describes what a run produced', () => {
    expect(runOutcome(run({ kind: 'classify', stats: { classified: 108, remaining: 4 } }))).toBe('108 replies classified, 4 left.');
    expect(runOutcome(run({ status: 'running' }))).toBe('In progress.');
    const long = 'x'.repeat(300);
    expect(runOutcome(run({ report: { summary: long } as InsightsRun['report'] })).length).toBe(241);
  });
  it('shows the latest analysis and classification, or says there is none', async () => {
    const runs = [
      run({ kind: 'classify', stats: { classified: 59, remaining: 0, guardrail: { blockedInput: 1, blockedOutput: 0, masked: 0, policies: { prompt_attack: 1 } } } }),
    ];
    render(<LatestAiRuns listRuns={async () => runs} version={0} />);
    const panel = await screen.findByRole('region', { name: 'Latest AI runs' });
    const classify = await within(panel).findByRole('article', { name: 'Reply classification' });
    expect(classify).toHaveTextContent('Succeeded');
    expect(classify).toHaveTextContent('59 replies classified.');
    expect(within(panel).getByRole('article', { name: 'Analysis' })).toHaveTextContent('No analysis yet.');
    expect(within(panel).getByRole('link', { name: 'Open Insights' })).toBeInTheDocument();
  });
});
