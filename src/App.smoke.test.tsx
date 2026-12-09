// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { aggregateSnapshots, applyFilters, buildSnapshots } from '@findingtrail/domain';
import { createDemoSource } from './data/demoSource';
import { demoRows, renderApp, setupUi } from './ui/testUtils';
setupUi();

describe('end-to-end smoke in demo mode (no credentials)', () => {
  it('list → filter → detail → dashboard → drill-down → export', async () => {
    const blobs: Blob[] = [];
    URL.createObjectURL = vi.fn((b: Blob) => (blobs.push(b), 'blob:smoke'));
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    renderApp(createDemoSource());
    // List
    expect(await screen.findByText(`${demoRows.length} threads`)).toBeInTheDocument();
    expect(screen.getByText('Demo mode: synthetic data')).toBeInTheDocument();

    // Filter
    await userEvent.click(within(screen.getByRole('group', { name: 'Severity' })).getByRole('button', { name: 'Critical' }));
    const crit = demoRows.filter((r) => r.thread.severity === 'critical').length;
    expect(await screen.findByText(`${crit} threads`)).toBeInTheDocument();

    // Detail and back
    await userEvent.click(screen.getAllByRole('link', { name: /^Open thread/ })[0]);
    expect(await screen.findByRole('list', { name: 'Conversation' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: /Back to list/ }));
    expect(await screen.findByText(`${crit} threads`)).toBeInTheDocument();

    // Dashboard y drill-down
    await userEvent.click(screen.getByRole('link', { name: 'Metrics' }));
    const agg = aggregateSnapshots(buildSnapshots(demoRows.map((r) => r.thread)), {});
    const sev = await screen.findByRole('region', { name: 'By severity' });
    const top = agg.bySeverity[0];
    await userEvent.click(within(sev).getByRole('link', { name: new RegExp(`: ${top.count}$`) }));
    expect(await screen.findByText(`${applyFilters(demoRows, top.drillDown).length} threads`)).toBeInTheDocument();

    // Export with the drill-down filters
    await userEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(await screen.findByText('Export downloaded.')).toBeInTheDocument();
    expect(blobs).toHaveLength(1);
    expect(blobs[0].size).toBeGreaterThan(100);
  });
});
