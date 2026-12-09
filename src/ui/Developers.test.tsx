// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { applyFilters, buildDevTracking } from '@findingtrail/domain';
import { createDemoSource } from '../data/demoSource';
import { demoRows, renderApp, setupUi } from './testUtils';
setupUi();
const dev = buildDevTracking(demoRows);
const names = (table: HTMLElement) =>
  within(table).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('link')[0].textContent);
describe('Developers', () => {
  it('lists the engineers, sorted by open findings first', async () => {
    renderApp(createDemoSource(), '#/developers');
    const table = await screen.findByRole('table', { name: 'Engineers' });
    expect(names(table)).toEqual(dev.map((d) => d.login));
    expect(within(table).getByRole('columnheader', { name: /Open findings/ })).toHaveAttribute('aria-sort', 'descending');
  });
  it('sorts by a column header and flips the direction', async () => {
    renderApp(createDemoSource(), '#/developers');
    const table = await screen.findByRole('table', { name: 'Engineers' });
    await userEvent.click(within(table).getByRole('button', { name: /Engineer/ }));
    expect(names(table)).toEqual([...dev.map((d) => d.login)].sort((a, b) => a.localeCompare(b)));
    expect(within(table).getByRole('columnheader', { name: /Engineer/ })).toHaveAttribute('aria-sort', 'ascending');
    await userEvent.click(within(table).getByRole('button', { name: /Engineer/ }));
    expect(names(table)).toEqual([...dev.map((d) => d.login)].sort((a, b) => b.localeCompare(a)));
    expect(within(table).getByRole('columnheader', { name: /Engineer/ })).toHaveAttribute('aria-sort', 'descending');
  });
  it('every number links to the explorer with exactly that many rows', async () => {
    renderApp(createDemoSource(), '#/developers');
    const table = await screen.findByRole('table', { name: 'Engineers' });
    const top = dev.find((d) => d.openTotal > 0)!;
    const link = within(table).getByRole('link', { name: `${top.login}: ${top.openTotal} open findings` });
    expect(applyFilters(demoRows, top.drillDown.open)).toHaveLength(top.openTotal);
    await userEvent.click(link);
    expect(await screen.findByText(`${top.openTotal} threads`)).toBeInTheDocument();
  });
  it('handled link matches the engineer threads with a reply', async () => {
    renderApp(createDemoSource(), '#/developers');
    const table = await screen.findByRole('table', { name: 'Engineers' });
    const d = dev.find((x) => x.handledCount > 0)!;
    const row = within(table).getAllByRole('row').find((r) => within(r).queryByRole('link', { name: d.login }))!;
    await userEvent.click(within(row).getByRole('link', { name: `${d.handledPct}%` }));
    expect(await screen.findByText(`${d.handledCount} threads`)).toBeInTheDocument();
  });
  it('shows the AI summary of an engineer matched by login', async () => {
    renderApp(createDemoSource(), '#/developers');
    const table = await screen.findByRole('table', { name: 'Engineers' });
    const run = (await createDemoSource().listInsightsRuns())[0];
    const first = run.report!.developers[0];
    expect(within(table).getByText(first.summary)).toBeInTheDocument();
  });
});
