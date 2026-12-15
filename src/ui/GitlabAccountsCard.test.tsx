// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../test/setup';
import { DEFAULT_TOOLS, type GitlabScannerAccount } from '@findingtrail/domain';
import { DataProvider } from '../data/DataProvider';
import type { AdminApi, DataSource } from '../data/types';
import { GitlabAccountsCard } from './GitlabAccountsCard';
import { demoRows, sourceFromRows } from './testUtils';

afterEach(() => cleanup());

function renderCard(stored: GitlabScannerAccount[], over: { readOnly?: boolean; mode?: 'demo' | 'amplify'; save?: AdminApi['setGitlabScannerAccounts'] } = {}) {
  const save = over.save ?? vi.fn(async () => {});
  const api = {
    getAdminSettings: vi.fn(async () => ({ tools: DEFAULT_TOOLS, demoMode: false, gitlabAccounts: stored })),
    setGitlabScannerAccounts: save,
  } as unknown as AdminApi;
  const source: DataSource = sourceFromRows(demoRows, { admin: api, mode: over.mode ?? 'amplify' });
  render(
    <DataProvider source={source}>
      <GitlabAccountsCard api={api} readOnly={over.readOnly ?? false} />
    </DataProvider>,
  );
  return { save };
}

describe('GitLab scanner accounts editor', () => {
  it('explains the list and shows the empty state', async () => {
    renderCard([]);
    expect(await screen.findByText(/Use this for scanners that comment as a normal GitLab user, such as Snyk\. Only exact usernames are accepted\./)).toBeInTheDocument();
    expect(screen.getByText(/No accounts listed/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save accounts' })).toBeDisabled();
  });
  it('adds an account and saves the whole list', async () => {
    const { save } = renderCard([{ username: 'snyk', tool: 'snyk' }]);
    await userEvent.type(await screen.findByLabelText('GitLab username'), ' service_account_project_1_ab12 ');
    await userEvent.selectOptions(screen.getByLabelText('Reads as'), 'sonarqube');
    await userEvent.click(screen.getByRole('button', { name: 'Add account' }));
    const list = screen.getByRole('list', { name: 'Listed GitLab scanner accounts' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    await userEvent.click(screen.getByRole('button', { name: 'Save accounts' }));
    expect(save).toHaveBeenCalledWith([
      { username: 'snyk', tool: 'snyk' },
      { username: 'service_account_project_1_ab12', tool: 'sonarqube' },
    ]);
    expect(await screen.findByRole('status')).toHaveTextContent('Saved.');
  });
  it('removes an account', async () => {
    const { save } = renderCard([{ username: 'snyk', tool: 'snyk' }]);
    await userEvent.click(await screen.findByRole('button', { name: 'Remove snyk' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save accounts' }));
    expect(save).toHaveBeenCalledWith([]);
  });
  it.each([
    ['', 'Enter a GitLab username.'],
    ['@snyk', 'Use the exact GitLab username'],
    ['snyk bot', 'Use the exact GitLab username'],
    ['SNYK', 'already listed'],
  ])('refuses the username %j with a message', async (value, text) => {
    renderCard([{ username: 'snyk', tool: 'snyk' }]);
    const input = await screen.findByLabelText('GitLab username');
    if (value) await userEvent.type(input, value);
    await userEvent.click(screen.getByRole('button', { name: 'Add account' }));
    expect(screen.getByRole('alert')).toHaveTextContent(text);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('button', { name: 'Save accounts' })).toBeDisabled();
  });
  it('shows a fixed message when saving fails, without the upstream text', async () => {
    renderCard([], { save: vi.fn(async () => { throw new Error('violates check constraint app_config_gitlab_scanner_accounts_valid'); }) });
    await userEvent.type(await screen.findByLabelText('GitLab username'), 'snyk');
    await userEvent.click(screen.getByRole('button', { name: 'Add account' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save accounts' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not save the list. Try again.');
    expect(alert).not.toHaveTextContent('constraint');
  });
  it('is read-only for auditors: the list shows, nothing can be edited', async () => {
    renderCard([{ username: 'snyk', tool: 'snyk' }], { readOnly: true });
    expect(await screen.findByText('snyk')).toBeInTheDocument();
    expect(screen.queryByLabelText('GitLab username')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Remove|Save|Add/ })).not.toBeInTheDocument();
  });
  it('is disabled in demo mode with an explanation', async () => {
    renderCard([], { mode: 'demo' });
    expect(await screen.findByText(/Demo mode: the list cannot be changed/)).toBeInTheDocument();
    expect(screen.queryByLabelText('GitLab username')).not.toBeInTheDocument();
  });
});
