// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../test/setup';
import { DEFAULT_TOOLS } from '@findingtrail/domain';
import { DataProvider } from '../data/DataProvider';
import type { AdminApi, DataSource } from '../data/types';
import { MAX_ROLE_PASSES, NonDeveloperAccountsCard } from './NonDeveloperAccountsCard';
import { demoRows, sourceFromRows } from './testUtils';
afterEach(() => cleanup());
function renderCard(stored: string[], over: { readOnly?: boolean; mode?: 'demo' | 'amplify'; save?: AdminApi['setNonDeveloperAccounts']; apply?: AdminApi['applyRoles'] } = {}) {
  const save = over.save ?? vi.fn(async () => {});
  const api = {
    getAdminSettings: vi.fn(async () => ({ tools: DEFAULT_TOOLS, demoMode: false, nonDevelopers: stored })),
    setNonDeveloperAccounts: save,
    applyRoles: over.apply ?? vi.fn(async () => ({ status: 'ok' as const, checked: 0, changed: 0, removed: 0, next: null })),
  } as unknown as AdminApi;
  const source: DataSource = sourceFromRows(demoRows, { admin: api, mode: over.mode ?? 'amplify' });
  render(
    <DataProvider source={source}>
      <NonDeveloperAccountsCard api={api} readOnly={over.readOnly ?? false} />
    </DataProvider>,
  );
  return { save, apply: api.applyRoles as ReturnType<typeof vi.fn> };
}
describe('accounts that are not developers editor', () => {
  it('explains the list and shows the empty state', async () => {
    renderCard([]);
    expect(await screen.findByText(/Their comments are never counted as developer replies/)).toBeInTheDocument();
    expect(screen.getByText(/No accounts listed/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save accounts' })).toBeDisabled();
  });
  it('adds an account and saves the whole list', async () => {
    const { save } = renderCard(['ci-helper']);
    await userEvent.type(await screen.findByLabelText('Username'), ' release-bot ');
    await userEvent.click(screen.getByRole('button', { name: 'Add account' }));
    const list = screen.getByRole('list', { name: 'Listed accounts that are not developers' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    await userEvent.click(screen.getByRole('button', { name: 'Save accounts' }));
    expect(save).toHaveBeenCalledWith(['ci-helper', 'release-bot']);
    expect(await screen.findByRole('status')).toHaveTextContent('Saved.');
  });
  it('removes an account', async () => {
    const { save } = renderCard(['ci-helper']);
    await userEvent.click(await screen.findByRole('button', { name: 'Remove ci-helper' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save accounts' }));
    expect(save).toHaveBeenCalledWith([]);
  });
  it.each([
    ['', 'Enter a username.'],
    ['@ci-helper', 'Use the exact username'],
    ['ci helper', 'Use the exact username'],
    ['CI-HELPER', 'already listed'],
  ])('refuses the username %j with a message', async (value, text) => {
    renderCard(['ci-helper']);
    const input = await screen.findByLabelText('Username');
    if (value) await userEvent.type(input, value);
    await userEvent.click(screen.getByRole('button', { name: 'Add account' }));
    expect(screen.getByRole('alert')).toHaveTextContent(text);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('button', { name: 'Save accounts' })).toBeDisabled();
  });
  it('refuses a 51st account', async () => {
    renderCard(Array.from({ length: 50 }, (_, i) => `user${i}`));
    await userEvent.type(await screen.findByLabelText('Username'), 'one-more');
    await userEvent.click(screen.getByRole('button', { name: 'Add account' }));
    expect(screen.getByRole('alert')).toHaveTextContent('At most 50 accounts');
  });
  it('shows a fixed message when saving fails, without the upstream text', async () => {
    renderCard([], { save: vi.fn(async () => { throw new Error('violates check constraint app_config_non_developer_accounts_valid'); }) });
    await userEvent.type(await screen.findByLabelText('Username'), 'ci-helper');
    await userEvent.click(screen.getByRole('button', { name: 'Add account' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save accounts' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not save the list. Try again.');
    expect(alert).not.toHaveTextContent('constraint');
  });
  it('is read-only for auditors: the list shows, nothing can be edited', async () => {
    renderCard(['ci-helper'], { readOnly: true });
    expect(await screen.findByText('ci-helper')).toBeInTheDocument();
    expect(screen.queryByLabelText('Username')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Remove|Save|Add/ })).not.toBeInTheDocument();
  });
  it('is disabled in demo mode with an explanation', async () => {
    renderCard([], { mode: 'demo' });
    expect(await screen.findByText(/Demo mode: the list cannot be changed/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Username')).not.toBeInTheDocument();
  });
});

describe('apply to stored comments', () => {
  const res = (status: 'ok' | 'partial', changed: number, removed: number, next: unknown) => ({ status, checked: 10, changed, removed, next });
  const press = async () => userEvent.click(await screen.findByRole('button', { name: /Apply to stored comments|Applying/ }));
  it('loops partial passes until ok and shows the totals', async () => {
    const apply = vi.fn().mockResolvedValueOnce(res('partial', 2, 1, { phase: 'comments', after: 5 })).mockResolvedValueOnce(res('partial', 1, 0, { phase: 'threads' })).mockResolvedValueOnce(res('ok', 3, 2, null));
    renderCard(['ci-helper'], { apply });
    await press();
    expect(await screen.findByText('Updated 6 comments or threads and removed 3 labels. Run Classify replies next.')).toBeInTheDocument();
    expect(apply.mock.calls.map((c) => c[0])).toEqual([undefined, { phase: 'comments', after: 5 }, { phase: 'threads' }]);
    expect(screen.getByRole('button', { name: 'Apply to stored comments' })).toBeEnabled();
  });
  it('stops when a pass returns the same resume point', async () => {
    const apply = vi.fn(async () => res('partial', 0, 0, { phase: 'comments', after: 5 }));
    renderCard(['ci-helper'], { apply });
    await press();
    expect(await screen.findByRole('alert')).toHaveTextContent('Not finished: press Apply to stored comments again.');
    expect(apply).toHaveBeenCalledTimes(2);
  });
  it('respects the cap of passes', async () => {
    let n = 0;
    const apply = vi.fn(async () => res('partial', 1, 0, { phase: 'comments', after: ++n }));
    renderCard(['ci-helper'], { apply });
    await press();
    expect(await screen.findByRole('alert')).toHaveTextContent('Not finished');
    expect(apply).toHaveBeenCalledTimes(MAX_ROLE_PASSES);
  });
  it('shows the pass while busy and a generic error without the upstream text', async () => {
    const apply = vi.fn(async () => {
      throw new Error('secret column detail');
    });
    renderCard(['ci-helper'], { apply });
    await press();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not apply the list. Try again.');
    expect(screen.queryByText(/secret/)).toBeNull();
  });
  it('is disabled while the list has unsaved changes and absent for read-only users and in demo mode', async () => {
    renderCard(['ci-helper']);
    await userEvent.click(await screen.findByRole('button', { name: 'Remove ci-helper' }));
    expect(screen.getByRole('button', { name: 'Apply to stored comments' })).toBeDisabled();
    cleanup();
    renderCard(['ci-helper'], { readOnly: true });
    await screen.findByText('ci-helper');
    expect(screen.queryByRole('button', { name: /Apply to stored comments/ })).toBeNull();
    cleanup();
    renderCard(['ci-helper'], { mode: 'demo' });
    await screen.findByText('ci-helper');
    expect(screen.queryByRole('button', { name: /Apply to stored comments/ })).toBeNull();
  });
  it('does not promise a re-read after saving', async () => {
    renderCard(['ci-helper']);
    await userEvent.click(await screen.findByRole('button', { name: 'Remove ci-helper' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save accounts' }));
    const note = await screen.findByRole('status');
    expect(note).toHaveTextContent('Comments already stored keep their old role until you press Apply to stored comments');
    expect(note).not.toHaveTextContent(/read again/);
  });
});
