// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../test/setup';
import { DEFAULT_TOOLS } from '@findingtrail/domain';
import { DataProvider } from '../data/DataProvider';
import type { AdminApi, DataSource } from '../data/types';
import { NonDeveloperAccountsCard } from './NonDeveloperAccountsCard';
import { demoRows, sourceFromRows } from './testUtils';
afterEach(() => cleanup());
function renderCard(stored: string[], over: { readOnly?: boolean; mode?: 'demo' | 'amplify'; save?: AdminApi['setNonDeveloperAccounts'] } = {}) {
  const save = over.save ?? vi.fn(async () => {});
  const api = {
    getAdminSettings: vi.fn(async () => ({ tools: DEFAULT_TOOLS, demoMode: false, nonDevelopers: stored })),
    setNonDeveloperAccounts: save,
  } as unknown as AdminApi;
  const source: DataSource = sourceFromRows(demoRows, { admin: api, mode: over.mode ?? 'amplify' });
  render(
    <DataProvider source={source}>
      <NonDeveloperAccountsCard api={api} readOnly={over.readOnly ?? false} />
    </DataProvider>,
  );
  return { save };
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
