// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../test/setup';
import type { AdminApi, RepoSetting } from '../data/types';
import { AddReposWizard, addableRepos, parseRepoList } from './AddReposWizard';

const repo = (fullName: string, over: Partial<RepoSetting> = {}): RepoSetting => ({
  fullName, source: 'github', external: false, archived: false, included: false, accessState: 'ok',
  lastSyncAt: null, syncState: null, lastError: null, cursor: null, ...over,
});
const REPOS = [repo('acme/web'), repo('acme/api'), repo('acme/tracked', { included: true }), repo('acme/locked', { accessState: 'no_access' }), repo('other/pub', { external: true })];

function fakeApi(over: Partial<AdminApi> = {}): AdminApi {
  return {
    syncRepos: vi.fn(async () => ({ accessible: 5, added: 1, lost: 0 })),
    setRepoIncluded: vi.fn(async () => {}),
    addPublicRepo: vi.fn(async (r: string) => {
      if (r.includes('missing')) throw new Error('Repository not found.');
      return r.replace('https://github.com/', '');
    }),
    startBackfill: vi.fn(async () => ({ status: 'ok' as const, remaining: [] })),
    classifyReplies: vi.fn(async () => ({ status: 'ok' as const, classified: 3, remaining: 0, skipped: 0, blocked: 0 })),
    generateInsights: vi.fn(async () => ({ status: 'succeeded' as const })),
    ...over,
  } as unknown as AdminApi;
}
const renderWizard = (api: AdminApi, onChanged = vi.fn(), onClose = vi.fn()) => {
  render(<AddReposWizard api={api} repos={REPOS} onChanged={onChanged} onClose={onClose} />);
  return screen.getByRole('region', { name: 'Add repositories' });
};
afterEach(() => cleanup());

describe('helpers', () => {
  it('offers only untracked, accessible repositories of the installation', () => {
    expect(addableRepos(REPOS).map((r) => r.fullName)).toEqual(['acme/api', 'acme/web']);
  });
  it('splits a pasted list by lines and commas and drops duplicates', () => {
    expect(parseRepoList(' a/b \n\nc/d, a/b\nhttps://github.com/e/f ')).toEqual(['a/b', 'c/d', 'https://github.com/e/f']);
  });
});

describe('AddReposWizard', () => {
  it('adds installation repositories and imports only those', async () => {
    const api = fakeApi();
    const w = renderWizard(api);
    expect(within(w).getByText('Step 1 of 3')).toBeInTheDocument();
    await userEvent.click(within(w).getByRole('button', { name: 'Next' }));
    const list = within(w).getByRole('list', { name: 'Repositories to add' });
    expect(within(list).getAllByRole('checkbox')).toHaveLength(2);
    await userEvent.type(within(w).getByRole('searchbox', { name: 'Filter repositories' }), 'web');
    await userEvent.click(within(w).getByRole('checkbox', { name: 'acme/web' }));
    await userEvent.click(within(w).getByRole('button', { name: 'Add 1 repository' }));
    expect(api.setRepoIncluded).toHaveBeenCalledWith('acme/web', true);
    await userEvent.click(await within(w).findByRole('button', { name: 'Import history' }));
    expect(api.startBackfill).toHaveBeenCalledWith(['acme/web']);
    expect(await within(w).findByText('Imported 1 repository: acme/web.')).toBeInTheDocument();
  });

  it('classifies the new replies in several passes, then generates the analysis', async () => {
    const classifyReplies = vi
      .fn()
      .mockResolvedValueOnce({ status: 'partial', classified: 50, remaining: 9 })
      .mockResolvedValueOnce({ status: 'ok', classified: 9, remaining: 0 });
    const api = fakeApi({ classifyReplies });
    const w = renderWizard(api);
    await userEvent.click(within(w).getByRole('button', { name: 'Next' }));
    await userEvent.click(within(w).getByRole('checkbox', { name: 'acme/web' }));
    await userEvent.click(within(w).getByRole('button', { name: 'Add 1 repository' }));
    await userEvent.click(await within(w).findByRole('button', { name: 'Import history' }));
    await userEvent.click(await within(w).findByRole('button', { name: 'Classify and analyze' }));
    expect(await within(w).findByText('Classified 59 replies and generated a new analysis.')).toBeInTheDocument();
    expect(classifyReplies).toHaveBeenCalledTimes(2);
    expect(api.generateInsights).toHaveBeenCalledWith({});
  });

  it('reports a failed classification and does not generate the analysis', async () => {
    const api = fakeApi({ classifyReplies: vi.fn(async () => { throw new Error('Model access denied.'); }) });
    const w = renderWizard(api);
    await userEvent.click(within(w).getByRole('button', { name: 'Next' }));
    await userEvent.click(within(w).getByRole('checkbox', { name: 'acme/web' }));
    await userEvent.click(within(w).getByRole('button', { name: 'Add 1 repository' }));
    await userEvent.click(await within(w).findByRole('button', { name: 'Import history' }));
    await userEvent.click(await within(w).findByRole('button', { name: 'Classify and analyze' }));
    expect(await within(w).findByRole('alert')).toHaveTextContent('Model access denied.');
    expect(api.generateInsights).not.toHaveBeenCalled();
  });

  it('adds several public repositories, reports each line and keeps the failed ones to fix', async () => {
    const api = fakeApi();
    const w = renderWizard(api);
    await userEvent.click(within(w).getByRole('radio', { name: /Any public repository/ }));
    await userEvent.click(within(w).getByRole('button', { name: 'Next' }));
    await userEvent.type(within(w).getByLabelText('Public repositories, one per line'), 'https://github.com/encoredev/encore{enter}owner/missing');
    await userEvent.click(within(w).getByRole('button', { name: 'Add' }));
    const results = await within(w).findByRole('list', { name: 'Results' });
    expect(results).toHaveTextContent('Added encoredev/encore');
    expect(results).toHaveTextContent('owner/missing: Repository not found.');
    expect(within(w).getByLabelText('Public repositories, one per line')).toHaveValue('owner/missing');
    await userEvent.click(within(w).getByRole('button', { name: 'Next: import 1 repository' }));
    await userEvent.click(within(w).getByRole('button', { name: 'Import history' }));
    expect(api.startBackfill).toHaveBeenCalledWith(['encoredev/encore']);
  });

  it('adds GitLab projects from the list and by URL when GitLab is connected', async () => {
    const api = fakeApi({
      syncGitlabProjects: vi.fn(async () => ({ accessible: 2, added: 1, lost: 0 })),
      addGitlabProject: vi.fn(async (p: string) => `gitlab.com/${p.replace('https://gitlab.com/', '')}`),
    });
    render(<AddReposWizard api={api} repos={[...REPOS, repo('gitlab.com/acme/web', { source: 'gitlab' })]} onChanged={vi.fn()} onClose={vi.fn()} gitlab />);
    const w = screen.getByRole('region', { name: 'Add repositories' });
    await userEvent.click(within(w).getByRole('radio', { name: /A GitLab project/ }));
    await userEvent.click(within(w).getByRole('button', { name: 'Next' }));
    expect(within(within(w).getByRole('list', { name: 'Repositories to add' })).getAllByRole('checkbox')).toHaveLength(1);
    await userEvent.click(within(w).getByRole('button', { name: 'Refresh list' }));
    expect(api.syncGitlabProjects).toHaveBeenCalled();
    await userEvent.type(within(w).getByLabelText('GitLab projects by path or URL, one per line'), 'https://gitlab.com/acme/ops');
    await userEvent.click(within(w).getByRole('button', { name: 'Add by URL' }));
    expect(await within(w).findByRole('list', { name: 'Results' })).toHaveTextContent('Added gitlab.com/acme/ops');
  });
  it('offers GitLab only when it is connected', () => {
    render(<AddReposWizard api={fakeApi()} repos={REPOS} onChanged={vi.fn()} onClose={vi.fn()} />);
    expect(screen.queryByRole('radio', { name: /A GitLab project/ })).not.toBeInTheDocument();
  });
  it('continues a paused import with the repositories still left', async () => {
    const startBackfill = vi
      .fn()
      .mockResolvedValueOnce({ status: 'partial', remaining: ['acme/api'] })
      .mockResolvedValueOnce({ status: 'ok', remaining: [] });
    const w = renderWizard(fakeApi({ startBackfill }));
    await userEvent.click(within(w).getByRole('button', { name: 'Next' }));
    await userEvent.click(within(w).getByRole('checkbox', { name: 'acme/api' }));
    await userEvent.click(within(w).getByRole('checkbox', { name: 'acme/web' }));
    await userEvent.click(within(w).getByRole('button', { name: 'Add 2 repositories' }));
    await userEvent.click(await within(w).findByRole('button', { name: 'Import history' }));
    expect(await within(w).findByText(/Paused with 1 repository left/)).toBeInTheDocument();
    await userEvent.click(within(w).getByRole('button', { name: 'Continue import' }));
    await waitFor(() => expect(startBackfill).toHaveBeenLastCalledWith(['acme/api']));
    expect(await within(w).findByText(/Imported 2 repositories/)).toBeInTheDocument();
  });

  it('shows an error and stays on the step', async () => {
    const w = renderWizard(fakeApi({ syncRepos: vi.fn(async () => { throw new Error('GitHub is not connected.'); }) }));
    await userEvent.click(within(w).getByRole('button', { name: 'Next' }));
    await userEvent.click(within(w).getByRole('button', { name: 'Refresh list' }));
    expect(await within(w).findByRole('alert')).toHaveTextContent('GitHub is not connected.');
    expect(within(w).getByText('Step 2 of 3')).toBeInTheDocument();
  });
});
