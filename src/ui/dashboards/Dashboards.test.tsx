// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { applyFilters, parseDashboardSpec, type DashboardSpec } from '@findingtrail/domain';
import type { Role } from '../../auth/authClient';
import { DataProvider } from '../../data/DataProvider';
import { createDemoSource } from '../../data/demoSource';
import type { DashboardsApi, SavedDashboard } from '../../data/types';
import { Dashboard } from '../Dashboard';
import { demoRows, renderApp, setupUi, sourceFromRows } from '../testUtils';

setupUi();

const specOf = (raw: unknown): DashboardSpec => {
  const r = parseDashboardSpec(raw);
  if (!r.ok) throw new Error(r.message);
  return r.spec;
};
const spec = specOf({
  version: 1,
  widgets: [
    { id: 'total', type: 'kpi', metric: 'threads', title: 'All findings' },
    { id: 'sev', type: 'breakdown', by: 'severity', title: 'Severity mix' },
    { id: 'age', type: 'backlog_age', title: 'Aging' },
  ],
});
const row = (over: Partial<SavedDashboard>): SavedDashboard => ({
  id: 'd1',
  ownerId: 'me',
  title: 'Board report',
  spec,
  published: false,
  mine: true,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-02T00:00:00Z',
  publishedAt: null,
  ...over,
});

/** In-memory API over a fixed list; `mine` rows are the viewer's own. */
function fakeApi(items: SavedDashboard[], over: Partial<DashboardsApi> = {}): DashboardsApi & { items: SavedDashboard[] } {
  let n = 0;
  const api: DashboardsApi & { items: SavedDashboard[] } = {
    items,
    sample: false,
    list: async () => items.map((d) => ({ ...d })),
    create: async (draft) => {
      const d = row({ id: `new-${++n}`, title: draft.title, spec: draft.spec });
      items.push(d);
      return d;
    },
    update: async (id, changes) => {
      const d = items.find((x) => x.id === id);
      if (d) Object.assign(d, changes);
    },
    remove: async (id) => {
      items.splice(items.findIndex((x) => x.id === id), 1);
    },
    setPublished: async (id, published) => {
      const d = items.find((x) => x.id === id);
      if (d) Object.assign(d, { published, publishedAt: published ? 'now' : null });
    },
    ...over,
  };
  return api;
}

function renderBoards(api: DashboardsApi | undefined, props: { board?: 'mine' | 'shared'; dash?: string; role?: Role } = {}) {
  const source = sourceFromRows(demoRows, { dashboards: api });
  return render(
    <DataProvider source={source}>
      <Dashboard filters={{}} board={props.board} dash={props.dash} role={props.role} />
    </DataProvider>,
  );
}

describe('Metrics tabs', () => {
  it('shows the three tabs and keeps Overview as the default', async () => {
    renderApp(createDemoSource(), '#/metrics');
    expect(await screen.findByRole('tab', { name: 'Overview', selected: true })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'My dashboards' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Shared' })).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'By severity' })).toBeInTheDocument();
  });

  it('switches tabs with the arrow keys', async () => {
    renderApp(createDemoSource(), '#/metrics');
    const overview = await screen.findByRole('tab', { name: 'Overview' });
    overview.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(await screen.findByRole('tab', { name: 'My dashboards', selected: true })).toHaveFocus();
    expect(window.location.hash).toBe('#/metrics?board=mine');
    await userEvent.keyboard('{ArrowRight}{ArrowRight}');
    expect(await screen.findByRole('tab', { name: 'Overview', selected: true })).toHaveFocus();
  });

  it('Customize copies the Overview into My dashboards and opens it in edit mode', async () => {
    renderApp(createDemoSource(), '#/metrics');
    await userEvent.click(await screen.findByRole('button', { name: 'Customize' }));
    expect(await screen.findByRole('toolbar', { name: 'Edit dashboard' })).toBeInTheDocument();
    expect(window.location.hash).toMatch(/^#\/metrics\?board=mine&dash=/);
    expect(screen.getByText(/12 of 12 widgets/)).toBeInTheDocument();
  });
  it('the Metrics link opens the start dashboard; the Overview tab still shows the Overview', async () => {
    window.localStorage.setItem('findingtrail-metrics-start', JSON.stringify({ scope: 'mine', id: 'gone' }));
    renderApp(createDemoSource(), '#/metrics');
    await waitFor(() => expect(window.location.hash).toBe('#/metrics?board=mine&dash=gone'));
    expect(await screen.findByText('That dashboard is not available.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Overview' }));
    expect(await screen.findByRole('region', { name: 'By severity' })).toBeInTheDocument();
    window.localStorage.removeItem('findingtrail-metrics-start');
  });
  it('hides the tabs when dashboards are not available', async () => {
    renderBoards(undefined);
    expect(await screen.findByRole('region', { name: 'By severity' })).toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
  });

  it('suggests New dashboard and the assistant when there are no dashboards', async () => {
    renderBoards(fakeApi([]), { board: 'mine' });
    expect(await screen.findByText('No dashboards yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '+ New dashboard' })).toBeInTheDocument();
    expect(screen.getByText(/ask the assistant: "Build a board-level dashboard with open critical findings and a weekly trend"/)).toBeInTheDocument();
  });

  it('lists dashboards with widget count and published badge', async () => {
    renderBoards(fakeApi([row({ published: true })]), { board: 'mine' });
    const link = await screen.findByRole('link', { name: 'Board report' });
    expect(link).toHaveAttribute('href', '#/metrics?board=mine&dash=d1');
    expect(screen.getByText(/3 widgets/)).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'My dashboards' })).getByText('Shared')).toBeInTheDocument();
  });

  it('labels the in-memory demo dashboards as sample and lets the demo user save and publish', async () => {
    const source = createDemoSource();
    await source.dashboards!.create({ title: 'Mine', spec });
    renderApp(source, '#/metrics?board=mine');
    expect(await screen.findByText(/Sample: demo data/)).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('link', { name: 'Mine' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Publish' }));
    expect(await screen.findByRole('button', { name: 'Unpublish' })).toBeInTheDocument();
  });
});

describe('Saved dashboard', () => {
  it('renders widgets whose links match the explorer counts', async () => {
    renderBoards(fakeApi([row({})]), { board: 'mine', dash: 'd1' });
    const kpi = await screen.findByRole('region', { name: 'All findings' });
    const expected = applyFilters(demoRows, { findingsOnly: true }).length;
    const link = within(kpi).getByRole('link');
    expect(link).toHaveAttribute('aria-label', `All findings: ${expected}`);
    expect(link.getAttribute('href')).toMatch(/^#\//);
    const sev = screen.getByRole('region', { name: 'Severity mix' });
    for (const a of within(sev).getAllByRole('link')) expect(a.getAttribute('href')).toContain('severity=');
    expect(screen.getByRole('region', { name: 'Aging' })).toBeInTheDocument();
  });

  it('renames and persists the title', async () => {
    const api = fakeApi([row({})]);
    renderBoards(api, { board: 'mine', dash: 'd1' });
    await userEvent.click(await screen.findByRole('button', { name: 'Rename' }));
    const input = screen.getByLabelText('Dashboard title');
    await userEvent.clear(input);
    await userEvent.type(input, 'Quarterly view');
    await userEvent.click(screen.getByRole('button', { name: 'Save title' }));
    await waitFor(() => expect(api.items[0].title).toBe('Quarterly view'));
    expect(await screen.findByRole('heading', { name: 'Quarterly view' })).toBeInTheDocument();
  });

  it('rejects an empty title', async () => {
    const api = fakeApi([row({})]);
    renderBoards(api, { board: 'mine', dash: 'd1' });
    await userEvent.click(await screen.findByRole('button', { name: 'Rename' }));
    await userEvent.clear(screen.getByLabelText('Dashboard title'));
    await userEvent.click(screen.getByRole('button', { name: 'Save title' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/1 to 80 characters/);
    expect(api.items[0].title).toBe('Board report');
  });

  it('reorders widgets in edit mode and stores the order only on Save', async () => {
    const api = fakeApi([row({})]);
    renderBoards(api, { board: 'mine', dash: 'd1' });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit dashboard' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Move Severity mix up' }));
    expect(api.items[0].spec.widgets.map((w) => w.id)).toEqual(['total', 'sev', 'age']);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.items[0].spec.widgets.map((w) => w.id)).toEqual(['sev', 'total', 'age']));
    expect(screen.queryByRole('toolbar', { name: 'Edit dashboard' })).not.toBeInTheDocument();
  });
  it('Cancel drops every change of the edit session', async () => {
    const api = fakeApi([row({})]);
    renderBoards(api, { board: 'mine', dash: 'd1' });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit dashboard' }));
    await userEvent.click(screen.getByRole('button', { name: 'Remove Aging' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(api.items[0].spec.widgets).toHaveLength(3);
    expect(await screen.findByRole('region', { name: 'Aging' })).toBeInTheDocument();
  });
  it('adds a widget from the gallery, edits its options and filters with a preview, resizes it and saves', async () => {
    const api = fakeApi([row({})]);
    renderBoards(api, { board: 'mine', dash: 'd1' });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit dashboard' }));
    await userEvent.click(screen.getByRole('button', { name: '+ Add widget' }));
    const gallery = screen.getByRole('region', { name: 'Add a widget' });
    await userEvent.click(within(gallery).getByRole('button', { name: 'Add Breakdown' }));
    const editor = await screen.findByRole('complementary', { name: /^Edit / });
    await userEvent.type(within(editor).getByLabelText('Title'), 'Open by tool');
    await userEvent.selectOptions(within(editor).getByLabelText('Group by'), 'tool');
    await userEvent.selectOptions(within(editor).getByLabelText('Severity'), 'critical');
    expect(within(editor).getByLabelText('Preview')).toHaveTextContent('Open by tool');
    await userEvent.click(within(editor).getByRole('button', { name: 'Apply' }));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Size of Open by tool' }), 'wide');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.items[0].spec.widgets).toHaveLength(4));
    expect(api.items[0].spec.widgets[3]).toMatchObject({ type: 'breakdown', by: 'tool', title: 'Open by tool', size: 'wide', filters: { severity: 'critical' } });
  });
  it('sets a widget color, chart style and height, the dashboard theme, and opens the editor by clicking the card', async () => {
    const api = fakeApi([row({})]);
    const { container } = renderBoards(api, { board: 'mine', dash: 'd1' });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit dashboard' }));
    const toolbar = screen.getByRole('toolbar', { name: 'Edit dashboard' });
    await userEvent.click(within(toolbar).getByRole('radio', { name: 'Cyan' }));
    expect(container.querySelector('.widget-grid.is-editing')).toHaveClass('wcolor-cyan');
    // Clicking the card itself opens its editor.
    await userEvent.click(within(container.querySelector('.widget-breakdown .widget-body') as HTMLElement).getByText('Severity mix'));
    const editor = await screen.findByRole('complementary', { name: 'Edit Severity mix' });
    await userEvent.click(within(editor).getByRole('radio', { name: 'Donut' }));
    await userEvent.click(within(within(editor).getByRole('group', { name: 'Color' })).getByRole('radio', { name: 'Green' }));
    await userEvent.selectOptions(within(editor).getByLabelText('Height'), 'tall');
    expect(within(editor).getByLabelText('Preview').querySelector('.donut-chart')).not.toBeNull();
    await userEvent.click(within(editor).getByRole('button', { name: 'Apply' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.items[0].spec.theme).toBe('cyan'));
    expect(api.items[0].spec.widgets[1]).toMatchObject({ id: 'sev', chart: 'donut', color: 'green', height: 'tall' });
    expect(container.querySelector('.widget-breakdown')).toHaveClass('wcolor-green', 'height-tall');
  });
  it('dashboard filters apply to every widget without being saved; a widget filter wins', async () => {
    const pinned = specOf({ version: 1, widgets: [
      { id: 'all', type: 'kpi', metric: 'threads', title: 'All' },
      { id: 'pin', type: 'kpi', metric: 'threads', title: 'Pinned', filters: { repo: demoRows[0]!.thread.repo } },
    ] });
    const api = fakeApi([row({ spec: pinned })]);
    renderBoards(api, { board: 'mine', dash: 'd1' });
    const value = async (name: string) => (await screen.findByRole('region', { name })).querySelector('.value')!.textContent;
    const repos = [...new Set(demoRows.map((r) => r.thread.repo))].sort();
    const other = repos.find((r) => r !== demoRows[0]!.thread.repo)!;
    const pinnedBefore = await value('Pinned');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Repository' }), other);
    await waitFor(async () => expect(await value('All')).toBe(String(applyFilters(demoRows, { repo: other, findingsOnly: true }).length)));
    expect(await value('Pinned')).toBe(pinnedBefore);
    expect(api.items[0].spec).toEqual(pinned);
  });
  it('creates a dashboard from a template and opens it in edit mode', async () => {
    const api = fakeApi([]);
    renderBoards(api, { board: 'mine' });
    await userEvent.click(await screen.findByRole('button', { name: '+ New dashboard' }));
    const form = screen.getByRole('form', { name: 'New dashboard' });
    await userEvent.click(within(form).getByRole('radio', { name: /Critical risk/ }));
    expect(within(form).getByLabelText('Dashboard title')).toHaveValue('Critical risk');
    await userEvent.click(within(form).getByRole('button', { name: 'Create and edit' }));
    await waitFor(() => expect(api.items).toHaveLength(1));
    expect(api.items[0].title).toBe('Critical risk');
    expect(window.location.hash).toBe(`#/metrics?board=mine&dash=${api.items[0].id}`);
  });
  it('remembers a dashboard as the start page of Metrics', async () => {
    window.localStorage.removeItem('findingtrail-metrics-start');
    const api = fakeApi([row({})]);
    renderBoards(api, { board: 'mine', dash: 'd1' });
    await userEvent.click(await screen.findByRole('button', { name: '☆ Use as my start page' }));
    expect(JSON.parse(window.localStorage.getItem('findingtrail-metrics-start')!)).toEqual({ scope: 'mine', id: 'd1' });
    expect(screen.getByRole('button', { name: '★ Start page' })).toHaveAttribute('aria-pressed', 'true');
    window.localStorage.removeItem('findingtrail-metrics-start');
  });

  it('asks for confirmation before deleting', async () => {
    const api = fakeApi([row({})]);
    renderBoards(api, { board: 'mine', dash: 'd1' });
    await userEvent.click(await screen.findByRole('button', { name: 'Delete dashboard' }));
    expect(api.items).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(api.items).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Delete dashboard' }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent('This cannot be undone');
    await userEvent.click(screen.getByRole('button', { name: 'Confirm delete' }));
    await waitFor(() => expect(api.items).toHaveLength(0));
  });

  it('shows a limit error from the API', async () => {
    const api = fakeApi([row({ mine: false, published: true, ownerId: 'other' })], {
      create: async () => {
        throw new Error('You reached the limit of 20 dashboards. Delete one first.');
      },
    });
    renderBoards(api, { board: 'shared', dash: 'd1' });
    await userEvent.click(await screen.findByRole('button', { name: 'Duplicate to My dashboards' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('limit of 20');
  });

  it('renders titles as text, never as HTML', async () => {
    const evil = '<img src=x onerror=alert(1)>';
    const bad = specOf({ version: 1, widgets: [{ id: 'a', type: 'kpi', metric: 'threads', title: evil }] });
    const { container } = renderBoards(fakeApi([row({ title: evil, spec: bad })]), { board: 'mine', dash: 'd1' });
    expect(await screen.findByRole('heading', { name: evil })).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: evil })).toBeInTheDocument();
    expect(container.querySelector('img')).toBeNull();
  });
});

describe('Shared dashboards and publish permissions', () => {
  const shared = () => fakeApi([row({ id: 's1', title: 'Org report', mine: false, published: true, ownerId: 'other' })]);

  it('duplicates a shared dashboard into an unpublished copy', async () => {
    const api = shared();
    renderBoards(api, { board: 'shared', dash: 's1', role: 'viewer' });
    await userEvent.click(await screen.findByRole('button', { name: 'Duplicate to My dashboards' }));
    await waitFor(() => expect(api.items).toHaveLength(2));
    expect(api.items[1].title).toBe('Copy of Org report');
    expect(api.items[1].published).toBe(false);
    expect(window.location.hash).toBe('#/metrics?board=mine&dash=new-1');
  });

  it.each<Role>(['viewer', 'auditor'])('%s can manage own dashboards but not publish or unpublish', async (role) => {
    const own = fakeApi([row({}), row({ id: 's1', title: 'Org report', mine: false, published: true, ownerId: 'other' })]);
    const { unmount } = renderBoards(own, { board: 'mine', dash: 'd1', role });
    expect(await screen.findByRole('button', { name: 'Rename' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete dashboard' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Publish' })).not.toBeInTheDocument();
    unmount();
    renderBoards(own, { board: 'shared', dash: 's1', role });
    expect(await screen.findByRole('button', { name: 'Duplicate to My dashboards' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Unpublish' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Rename' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete dashboard' })).not.toBeInTheDocument();
  });

  it('admin publishes an own dashboard and unpublishes any shared one', async () => {
    const api = fakeApi([row({}), row({ id: 's1', title: 'Org report', mine: false, published: true, ownerId: 'other' })]);
    const { unmount } = renderBoards(api, { board: 'mine', dash: 'd1', role: 'admin' });
    await userEvent.click(await screen.findByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(api.items[0].published).toBe(true));
    expect(await screen.findByRole('button', { name: 'Unpublish' })).toBeInTheDocument();
    unmount();
    renderBoards(api, { board: 'shared', dash: 's1', role: 'admin' });
    await userEvent.click(await screen.findByRole('button', { name: 'Unpublish' }));
    await waitFor(() => expect(api.items[1].published).toBe(false));
    expect(screen.queryByRole('button', { name: 'Publish' })).not.toBeInTheDocument();
  });
});
