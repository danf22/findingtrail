// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyFilters, repoHost, type ThreadRow } from '@findingtrail/domain';
import { DataProvider } from '../data/DataProvider';
import { createDemoSource } from '../data/demoSource';
import { Explorer } from './Explorer';
import { demoRows, renderApp, setupUi, sourceFromRows } from './testUtils';
setupUi();
const bodyRows = (n = 1) => within(screen.getAllByRole('table')[0]).getAllByRole('row').slice(n);
const quick = (group: string, name: string) => within(screen.getByRole('group', { name: group })).getByRole('button', { name });
const cardItems = () => within(screen.getByRole('list', { name: 'Threads' })).getAllByRole('listitem');
describe('Explorer', () => {
  it('shows the demo mode banner, the paginated list and the total', async () => {
    renderApp(createDemoSource());
    expect(await screen.findByText(`${demoRows.length} threads`)).toBeInTheDocument();
    expect(screen.getByText('Demo mode: synthetic data')).toBeInTheDocument();
    expect(cardItems()).toHaveLength(25);
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText(/Page 2 of/)).toBeInTheDocument();
  });
  it('filtering by severity reduces the rows', async () => {
    renderApp(createDemoSource());
    await screen.findByText(`${demoRows.length} threads`);
    await userEvent.click(quick('Severity', 'Critical'));
    expect(quick('Severity', 'Critical')).toHaveAttribute('aria-pressed', 'true');
    const expected = demoRows.filter((r) => r.thread.severity === 'critical').length;
    expect(await screen.findByText(`${expected} threads`)).toBeInTheDocument();
    expect(window.location.hash).toContain('severity=critical');
  });
  it('filters by tool and shows tool badges', async () => {
    renderApp(createDemoSource());
    await screen.findByText(`${demoRows.length} threads`);
    expect(screen.getAllByText('Aikido', { selector: '.tool-badge' }).length).toBeGreaterThan(0);
    await userEvent.click(quick('Tool', 'Aikido'));
    expect(window.location.hash).toContain('tool=aikido');
    expect(screen.getByText('Tool: Aikido')).toBeInTheDocument();
  });
  it('filters by source: GitHub or GitLab', async () => {
    renderApp(createDemoSource());
    await screen.findByText(`${demoRows.length} threads`);
    await userEvent.click(quick('Source', 'GitLab'));
    expect(window.location.hash).toContain('host=gitlab');
    expect(screen.getByText('Source: GitLab')).toBeInTheDocument();
    // The demo includes synthetic GitLab merge requests.
    const gitlab = demoRows.filter((r) => repoHost(r.thread.repo) === 'gitlab').length;
    expect(gitlab).toBeGreaterThan(0);
    expect(await screen.findByText(`${gitlab} threads`)).toBeInTheDocument();
    await userEvent.click(quick('Source', 'GitHub'));
    expect(await screen.findByText(`${demoRows.length - gitlab} threads`)).toBeInTheDocument();
  });
  it('the Responding dev filter lists developers and not other_bot authors', async () => {
    const base = demoRows[0]!;
    const rows: ThreadRow[] = [
      {
        ...base,
        comments: [
          ...base.comments.filter((c) => c.role === 'aikido').slice(0, 1),
          { githubId: 9_001, author: 'zed-dev', role: 'dev', body: 'ok', createdAt: base.thread.createdAt, deleted: false, url: '' },
          { githubId: 9_002, author: 'ci-helper', role: 'other_bot', body: 'ok', createdAt: base.thread.createdAt, deleted: false, url: '' },
        ],
      },
    ];
    renderApp(sourceFromRows(rows));
    await screen.findByText('1 threads');
    await userEvent.click(screen.getByRole('button', { name: /More filters/ }));
    const select = screen.getByLabelText('Responding dev');
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['All', 'zed-dev']);
  });
  const githubOnly = demoRows.filter((r) => repoHost(r.thread.repo) === 'github');
  it('explains an empty GitLab filter when the dataset has no GitLab threads', async () => {
    renderApp(sourceFromRows(githubOnly), '#/?host=gitlab');
    expect(await screen.findByText('No GitLab threads yet.')).toBeInTheDocument();
    expect(screen.getByText('Ask an admin to connect a GitLab project to see them here.')).toBeInTheDocument();
    expect(screen.queryByText('No threads match the filters.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open Admin' })).not.toBeInTheDocument();
  });
  it('offers an Open Admin button to admins when the dataset has no GitLab threads', async () => {
    render(<DataProvider source={sourceFromRows(githubOnly)}><Explorer filters={{ host: 'gitlab' }} role="admin" /></DataProvider>);
    expect(await screen.findByText('No GitLab threads yet.')).toBeInTheDocument();
    expect(screen.getByText('Connect a GitLab project in Admin to see them here.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Open Admin' }));
    expect(window.location.hash).toBe('#/admin');
  });
  it('keeps the generic empty message when GitLab threads exist but the filters match nothing', async () => {
    renderApp(sourceFromRows(demoRows), '#/?host=gitlab&text=zzznonexistent');
    expect(await screen.findByText('No threads match the filters.')).toBeInTheDocument();
    expect(screen.queryByText('No GitLab threads yet.')).not.toBeInTheDocument();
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
    expect(quick('Severity', 'High')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Severity: High')).toBeInTheDocument();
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
    await waitFor(() => expect(quick('Severity', 'Critical')).toHaveAttribute('aria-pressed', 'true'));
  });

  it('removes one active filter chip and clears all', async () => {
    renderApp(createDemoSource(), '#/?severity=high&resolved=0');
    await screen.findByRole('group', { name: 'Active filters' });
    await userEvent.click(screen.getByRole('button', { name: 'Remove filter Severity: High' }));
    expect(window.location.hash).not.toContain('severity');
    expect(window.location.hash).toContain('resolved=0');
    await userEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(screen.queryByRole('group', { name: 'Active filters' })).toBeNull();
  });

  it('the More filters panel applies the secondary filters and counts them', async () => {
    renderApp(createDemoSource());
    await screen.findByText(`${demoRows.length} threads`);
    const toggle = screen.getByRole('button', { name: /More filters/ });
    expect(screen.queryByRole('region', { name: 'More filters' })).toBeNull();
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await userEvent.selectOptions(await screen.findByLabelText('PR state'), 'merged');
    expect(window.location.hash).toContain('prState=merged');
    expect(await screen.findByRole('button', { name: /More filters\s*1/ })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'More filters' })).toBeNull();
  });
});

describe('KPI strip', () => {
  it('shows live figures and the severity distribution for the filters', async () => {
    renderApp(createDemoSource());
    const kpis = await screen.findByRole('region', { name: /Key figures/ });
    const crit = demoRows.filter((r) => r.thread.severity === 'critical').length;
    await waitFor(() => expect(within(kpis).getByRole('button', { name: `Critical: ${crit}` })).toBeInTheDocument());
    expect(within(kpis).getByText(String(demoRows.length))).toBeInTheDocument();
  });

  it('clicking a KPI or a distribution segment applies the filter', async () => {
    renderApp(createDemoSource());
    const kpis = await screen.findByRole('region', { name: /Key figures/ });
    await userEvent.click(await within(kpis).findByRole('button', { name: /^Open/ }));
    expect(window.location.hash).toContain('resolved=0');
    const open = applyFilters(demoRows, { resolved: false }).length;
    expect(await screen.findByText(`${open} threads`)).toBeInTheDocument();
    const crit = applyFilters(demoRows, { resolved: false, severity: 'critical' }).length;
    await userEvent.click(within(kpis).getByRole('button', { name: /^Critical: \d+$/ }));
    expect(window.location.hash).toContain('severity=critical');
    expect(await screen.findByText(`${crit} threads`)).toBeInTheDocument();
    await userEvent.click(within(kpis).getByRole('button', { name: /^With dev reply/ }));
    expect(window.location.hash).toContain('hasDevReply=1');
  });
});

describe('View toggle and keyboard navigation', () => {
  beforeEach(() => window.localStorage.clear());

  it('switches between cards and the dense table and remembers the choice', async () => {
    const { unmount } = renderApp(createDemoSource());
    await screen.findByText(`${demoRows.length} threads`);
    expect(screen.queryByRole('table')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Table' }));
    expect(bodyRows()).toHaveLength(25);
    expect(screen.getByRole('button', { name: 'Table' })).toHaveAttribute('aria-pressed', 'true');
    unmount();
    renderApp(createDemoSource());
    await screen.findByText(`${demoRows.length} threads`);
    expect(screen.getByRole('table')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cards' }));
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('cards show owner/name, accessible status labels and a GitHub link', async () => {
    renderApp(createDemoSource());
    await screen.findByText(`${demoRows.length} threads`);
    const first = cardItems()[0];
    expect(within(first).getByText(/^Status: /)).toBeInTheDocument();
    expect(within(first).getByText(/^Dev reply: /)).toBeInTheDocument();
    const gh = within(first).getByRole('link', { name: /Open on GitHub/ });
    expect(gh).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it.each(['Cards', 'Table'])('arrow keys move focus between threads and Enter opens one (%s)', async (view) => {
    renderApp(createDemoSource());
    await screen.findByText(`${demoRows.length} threads`);
    await userEvent.click(screen.getByRole('button', { name: view }));
    const links = screen.getAllByRole('link', { name: /Open thread/ });
    links[0].focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(links[1]).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}{ArrowUp}');
    expect(links[1]).toHaveFocus();
    await userEvent.keyboard('{End}');
    expect(links[links.length - 1]).toHaveFocus();
    await userEvent.keyboard('{Home}');
    expect(links[0]).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByRole('heading', { level: 2, name: /PR #/ })).toBeInTheDocument();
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
  it('filters by reply type with an active chip', async () => {
    renderApp(createDemoSource());
    await screen.findByText(`${demoRows.length} threads`);
    await userEvent.click(screen.getByRole('button', { name: /More filters/ }));
    await userEvent.selectOptions(await screen.findByLabelText('Reply type'), 'false_positive');
    expect(window.location.hash).toContain('classification=false_positive');
    expect(await screen.findByRole('button', { name: 'Remove filter Reply type: False positive' })).toBeInTheDocument();
    const expected = (await createDemoSource().listAllThreadRows({ classification: 'false_positive' })).length;
    expect(expected).toBeGreaterThan(0);
    expect(await screen.findByText(`${expected} threads`)).toBeInTheDocument();
  });
});
