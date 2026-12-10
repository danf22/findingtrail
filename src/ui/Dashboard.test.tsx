// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { aggregateSnapshots, applyFilters, buildSnapshots } from '@findingtrail/domain';
import { createDemoSource } from '../data/demoSource';
import { demoRows, renderApp, setupUi, sourceFromRows } from './testUtils';
import { formatDuration } from './Dashboard';
setupUi();
const agg = aggregateSnapshots(buildSnapshots(demoRows.map((r) => r.thread)), {});
describe('Dashboard', () => {
  it('shows cards, charts, backlog and merged PRs with an open finding', async () => {
    renderApp(createDemoSource(), '#/metrics');
    expect(await screen.findByRole('link', { name: new RegExp(`^Threads: ${agg.total.count}`) })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: new RegExp(`With dev reply: ${agg.withReply.pct}%`) })).toBeInTheDocument();
    for (const t of ['By tool', 'By finding type', 'By severity', 'By repository', 'Weekly trend', 'Backlog without reply', 'Merged PRs with open finding']) {
      expect(screen.getByRole('region', { name: t })).toBeInTheDocument();
    }
  });
  it('clicking a bar navigates to the explorer with the same number of rows', async () => {
    renderApp(createDemoSource(), '#/metrics');
    const sev = await screen.findByRole('region', { name: 'By severity' });
    const top = agg.bySeverity[0];
    await userEvent.click(within(sev).getByRole('link', { name: new RegExp(`: ${top.count}$`) }));
    const expected = applyFilters(demoRows, top.drillDown).length;
    expect(expected).toBe(top.count);
    expect(await screen.findByText(`${top.count} threads`)).toBeInTheDocument();
  });
  it('clicking the resolved card matches the metric value', async () => {
    renderApp(createDemoSource(), '#/metrics');
    await userEvent.click(await screen.findByRole('link', { name: /^Resolved:/ }));
    expect(await screen.findByText(`${agg.resolved.count} threads`)).toBeInTheDocument();
  });
  it('clicking merged with open finding matches the displayed number', async () => {
    renderApp(createDemoSource(), '#/metrics');
    const panel = await screen.findByRole('region', { name: 'Merged PRs with open finding' });
    const link = within(panel).getAllByRole('link')[0];
    const n = Number(link.textContent!.match(/(\d+) threads/)![1]);
    await userEvent.click(link);
    expect(await screen.findByText(`${n} threads`)).toBeInTheDocument();
  });
  it('filters by repository and keeps the range in the drill-down', async () => {
    renderApp(createDemoSource(), '#/metrics');
    const repo = demoRows[0].thread.repo;
    await userEvent.selectOptions(await screen.findByLabelText('Repository'), repo);
    const expected = aggregateSnapshots(buildSnapshots(demoRows.filter((r) => r.thread.repo === repo).map((r) => r.thread)), {}).total.count;
    expect(await screen.findByRole('link', { name: new RegExp(`^Threads: ${expected}`) })).toBeInTheDocument();
  });
  it('empty, loading and error states with retry', async () => {
    const { unmount } = renderApp(sourceFromRows([]), '#/metrics');
    expect(await screen.findByText('No data for the selected range.')).toBeInTheDocument();
    unmount();
    const loading = renderApp(sourceFromRows([], { listAllThreadRows: () => new Promise(() => {}) }), '#/metrics');
    expect(await screen.findByText('Loading metrics…')).toBeInTheDocument();
    loading.unmount();
    const real = sourceFromRows(demoRows);
    const fn = vi.fn().mockRejectedValueOnce(new Error('x')).mockImplementation(real.listAllThreadRows);
    renderApp({ ...real, listAllThreadRows: fn }, '#/metrics');
    expect(await screen.findByText('Could not load metrics.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('region', { name: 'By severity' })).toBeInTheDocument();
  });
  it('formatDuration', () => {
    expect(formatDuration(null)).toBe('—');
    expect(formatDuration(3_600_000 * 5)).toBe('5 h');
    expect(formatDuration(3_600_000 * 72)).toBe('3 d');
    expect(formatDuration(86_400_000 * 91)).toBe('3 mo');
    expect(formatDuration(86_400_000 * 787.8)).toBe('2.2 y');
  });
});
