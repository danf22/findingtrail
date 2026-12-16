import { describe, expect, it } from 'vitest';
import { authorRules, checkNonDeveloperAccounts, isGitlabReservedBot, nonDeveloperAccountsOrEmpty } from './author-rules';
import { classifyAuthor } from './authors';
import { withGitlabAccounts } from './gitlab-accounts';
import { DEFAULT_TOOLS } from './tools';

describe('isGitlabReservedBot', () => {
  it.each(['project_42_bot_a1b2c3', 'project_42_bot', 'project_42_bot1', 'group_7_bot_ZZ9y', 'group_7_bot', 'service_account_project_9_ab12', 'Project_42_Bot_A1'])('matches %s', (u) => {
    expect(isGitlabReservedBot(u)).toBe(true);
  });
  it.each(['project_1_botanist', 'xproject_1_bot_a', 'projects_1_bot', 'project_bot_a', 'project_1_bot_a_b', 'group_x_bot_a', 'my_service_account_1', 'service-account_1', 'alice'])('rejects %s', (u) => {
    expect(isGitlabReservedBot(u)).toBe(false);
  });
});

describe('checkNonDeveloperAccounts', () => {
  it('accepts an empty list and valid names', () => {
    expect(checkNonDeveloperAccounts([])).toEqual({ ok: true, accounts: [] });
    expect(checkNonDeveloperAccounts(['ci-helper', 'build.user'])).toEqual({ ok: true, accounts: ['ci-helper', 'build.user'] });
    expect(checkNonDeveloperAccounts(['a'.repeat(255)]).ok).toBe(true);
    expect(checkNonDeveloperAccounts(Array.from({ length: 50 }, (_, i) => `u${i}`)).ok).toBe(true);
  });
  it.each([
    ['not an array', 'ci-helper', 'shape'],
    ['object entry', [{ username: 'ci-helper' }], 'username'],
    ['non-string entry', [5], 'username'],
    ['empty name', [''], 'username'],
    ['spaces', ['ci helper'], 'username'],
    ['at sign', ['@ci'], 'username'],
    ['too long', ['a'.repeat(256)], 'username'],
    ['duplicate ignoring case', ['ci-helper', 'CI-Helper'], 'duplicate'],
    ['more than 50', Array.from({ length: 51 }, (_, i) => `u${i}`), 'too_many'],
  ])('refuses %s', (_n, value, reason) => {
    expect(checkNonDeveloperAccounts(value)).toEqual({ ok: false, reason });
  });
  it('reads an invalid stored value as an empty list', () => {
    expect(nonDeveloperAccountsOrEmpty('x')).toEqual([]);
    expect(nonDeveloperAccountsOrEmpty(['ci-helper'])).toEqual(['ci-helper']);
  });
});

describe('classifyAuthor with rules', () => {
  it('is unchanged without rules', () => {
    expect(classifyAuthor('ci-helper', 'User')).toBe('dev');
    expect(classifyAuthor('project_42_bot_a1b2c3', 'User')).toBe('dev');
  });
  it('reads a listed login as other_bot, ignoring case', () => {
    const rules = authorRules(['CI-Helper'], false);
    expect(classifyAuthor('ci-helper', 'User', DEFAULT_TOOLS, rules)).toBe('other_bot');
    expect(classifyAuthor('alice', 'User', DEFAULT_TOOLS, rules)).toBe('dev');
  });
  it('reads reserved GitLab names as other_bot only when the rules say GitLab', () => {
    expect(classifyAuthor('project_42_bot_a1b2c3', 'User', DEFAULT_TOOLS, authorRules([], true))).toBe('other_bot');
    expect(classifyAuthor('project_42_bot_a1b2c3', 'User', DEFAULT_TOOLS, authorRules([], false))).toBe('dev');
  });
  it('keeps a listed scanner account a scanner', () => {
    const tools = withGitlabAccounts(DEFAULT_TOOLS, [{ username: 'service_account_project_9_ab12', tool: 'snyk' }]);
    const rules = authorRules(['service_account_project_9_ab12'], true);
    expect(classifyAuthor('service_account_project_9_ab12', 'Bot', tools, rules)).toBe('aikido');
    expect(classifyAuthor('service_account_other_1', 'Bot', tools, rules)).toBe('other_bot');
  });
});
