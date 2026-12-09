// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { applyFilters, type ThreadRow } from '@aikido-insights/domain';
import { createDemoSource } from '../data/demoSource';
import { demoRows, renderApp, setupUi, sourceFromRows } from './testUtils';
setupUi();
const bodyRows = (n = 1) => within(screen.getAllByRole('table')[0]).getAllByRole('row').slice(n);
describe('Explorer', () => {
  it('shows the demo mode banner, the paginated list and the total', async () => {
    renderApp(createDemoSource());
    expect(await screen.findByText(`${demoRows.length} threads`)).toBeInTheDocument();
    expect(screen.getByText('Demo mode: synthetic data')).toBeInTheDocument();
    expect(bodyRows()).toHaveLength(25);
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText(/Page 2 of/)).toBeInTheDocument();
  });
  it('filtering by severity reduces the rows', async () => {
    renderApp(createDemoSource());
    await screen.findByText(`${demoRows.length} threads`);
    await userEvent.selectOptions(screen.getByLabelText('Severity'), 'critical');
    const expected = demoRows.filter((r) => r.thread.severity === 'critical').length;
    expect(await screen.findByText(`${expected} threads`)).toBeInTheDocument();
    expect(window.location.hash).toContain('severity=critical');
  });
  it('filters by tool and shows tool badges', async () => {
    renderApp(createDemoSource());
    await screen.findByText(`${demoRows.length} threads`);
    expect(screen.getAllByText('Aikido', { selector: '.tool-badge' }).length).toBeGreaterThan(0);
    await userEvent.selectOptions(screen.getByLabelText('Tool'), 'aikido');
    expect(window.location.hash).toContain('tool=aikido');
    expect(screen.getByText('Tool: Aikido')).toBeInTheDocument();
  });
  it('filters by free text with debounce', async () => {
    renderApp(createDemoSource());
    await screen.findByText(`${demoRows.length} threads`);
    await userEvent.type(screen.getByLabelText('Search text'), 'zzznonexistent');
    expect(await screen.findByText('No threads match the filters.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText(`${demoRows.length} threads`)).toBeInTheDocument();
  });
  it('initializes the filters from the hash', async () => {
    renderApp(createDemoSource(), '#/?resolved=0&severity=high');
    const expected = applyFilters(demoRows, { resolved: false, severity: 'high' }).length;
    expect(await screen.findByText(`${expected} threads`)).toBeInTheDocument();
    expect(screen.getByLabelText('Severity')).toHaveValue('high');
  });
  it('shows the loading state', async () => {
    const never = sourceFromRows(demoRows, { listThreadRows: () => new Promise(() => {}) });
    renderApp(never);
    expect(await screen.findByText('Loading threads…')).toBeInTheDocument();
  });
  it('shows an error with retry', async () => {
    const real = sourceFromRows(demoRows);
    const fn = vi.fn().mockRejectedValueOnce(new Error('x')).mockImplementation(real.listThreadRows);
    renderApp({ ...real, listThreadRows: fn });
    expect(await screen.findByText('Could not load threads.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(`${demoRows.length} threads`)).toBeInTheDocument();
  });
  it('opens the detail from the list and returns with the filters', async () => {
    renderApp(createDemoSource(), '#/?severity=critical');
    const link = (await screen.findAllByRole('link', { name: /Open thread/ }))[0];
    await userEvent.click(link);
    expect(await screen.findByRole('heading', { level: 2, name: /PR #/ })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Conversation' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: /Back to list/ }));
    await waitFor(() => expect(screen.getByLabelText('Severity')).toHaveValue('critical'));
  });
});
describe('Detail', () => {
  const base: ThreadRow = demoRows.find((r) => r.thread.kind === 'inline')!;
  const row = (body: string, kind: 'inline' | 'conversation' = 'inline'): ThreadRow => ({
    ...base,
    thread: { ...base.thread, kind },
    comments: [{ ...base.comments[0], body }],
  });
  const open = (r: ThreadRow) => renderApp(sourceFromRows([r]), `#/thread/${encodeURIComponent(r.thread.id)}`);
  it('does not let script, onerror or javascript: reach the DOM', async () => {
    const { container } = open(
      row('Hello <script>alert(1)</script> <img src=x onerror=alert(2)> [click](javascript:alert(3)) **bold**'),
    );
    expect(await screen.findByText('bold')).toBeInTheDocument();
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[onerror]')).toBeNull();
    expect(container.innerHTML).not.toMatch(/href="javascript:/i);
  });
  it('external links carry rel noopener noreferrer', async () => {
    const { container } = open(row('[site](https://example.com)'));
    const a = await screen.findByRole('link', { name: 'site' });
    expect(a).toHaveAttribute('rel', 'noopener noreferrer');
    expect(container.querySelector('a[href*="discussion_r"]')).toHaveAttribute('rel', 'noopener noreferrer');
  });
  it('shows [REDACTED] instead of credentials', async () => {
    const secret = 'AKIA' + 'ABCDEFGHIJKLMNOP';
    const { container } = open(row(`key ${secret}`));
    expect(await screen.findByText(/\[REDACTED\]/)).toBeInTheDocument();
    expect(container.textContent).not.toContain(secret);
  });
  it('the approximate association notice only appears for conversation threads', async () => {
    const { unmount } = open(row('hello', 'conversation'));
    expect(await screen.findByText(/Approximate association/)).toBeInTheDocument();
    unmount();
    open(row('hello', 'inline'));
    await screen.findByRole('list', { name: 'Conversation' });
    expect(screen.queryByText(/Approximate association/)).toBeNull();
  });
  it('nonexistent thread', async () => {
    renderApp(sourceFromRows([]), '#/thread/nada');
    expect(await screen.findByText(/The thread does not exist/)).toBeInTheDocument();
  });
  it('error loading the detail', async () => {
    renderApp(sourceFromRows([], { getThread: () => Promise.reject(new Error('x')) }), '#/thread/x');
    expect(await screen.findByText('Could not load thread.')).toBeInTheDocument();
  });
});
