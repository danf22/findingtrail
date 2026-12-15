import { describe, expect, it } from 'vitest';
import { checkGitlabScannerAccounts, gitlabScannerAccountsOrEmpty, withGitlabAccounts } from './gitlab-accounts';
import { DEFAULT_TOOLS, matchTool } from './tools';

const ok = [{ username: 'snyk', tool: 'snyk' }];
describe('checkGitlabScannerAccounts', () => {
  it('accepts a list of exact usernames with known tools, including service accounts', () => {
    expect(checkGitlabScannerAccounts([])).toEqual({ ok: true, accounts: [] });
    expect(checkGitlabScannerAccounts([...ok, { username: 'service_account_project_20904682_ab12cd', tool: 'snyk' }]).ok).toBe(true);
  });
  it.each([
    ['not an array', { username: 'snyk', tool: 'snyk' }, 'shape'],
    ['extra key', [{ username: 'snyk', tool: 'snyk', x: 1 }], 'shape'],
    ['missing tool', [{ username: 'snyk' }], 'shape'],
    ['empty name', [{ username: '', tool: 'snyk' }], 'username'],
    ['spaces', [{ username: 'snyk bot', tool: 'snyk' }], 'username'],
    ['at sign', [{ username: '@snyk', tool: 'snyk' }], 'username'],
    ['pattern characters', [{ username: 'snyk.*', tool: 'snyk' }], 'username'],
    ['too long', [{ username: 'a'.repeat(256), tool: 'snyk' }], 'username'],
    ['unknown tool', [{ username: 'snyk', tool: 'nope' }], 'tool'],
    ['duplicate ignoring case', [...ok, { username: 'SNYK', tool: 'wiz' }], 'duplicate'],
    ['more than 50', Array.from({ length: 51 }, (_, i) => ({ username: `u${i}`, tool: 'snyk' })), 'too_many'],
  ])('refuses %s', (_n, value, reason) => {
    expect(checkGitlabScannerAccounts(value)).toEqual({ ok: false, reason });
  });
  it('accepts 255 characters and 50 entries', () => {
    expect(checkGitlabScannerAccounts([{ username: 'a'.repeat(255), tool: 'snyk' }]).ok).toBe(true);
    expect(checkGitlabScannerAccounts(Array.from({ length: 50 }, (_, i) => ({ username: `u${i}`, tool: 'snyk' }))).ok).toBe(true);
  });
  it('reads an invalid stored value as an empty list', () => {
    expect(gitlabScannerAccountsOrEmpty('x')).toEqual([]);
    expect(gitlabScannerAccountsOrEmpty(ok)).toEqual(ok);
  });
});
describe('withGitlabAccounts and matchTool', () => {
  const tools = withGitlabAccounts(DEFAULT_TOOLS, [{ username: 'Service_Account_1', tool: 'snyk' }]);
  it('matches an exact account of a bot author to its tool, ignoring case', () => {
    expect(matchTool('service_account_1', tools, 'Bot')?.id).toBe('snyk');
    expect(matchTool('SERVICE_ACCOUNT_1', tools, 'Bot')?.id).toBe('snyk');
  });
  it('does not match look-alikes, and never a human author', () => {
    expect(matchTool('service_account_1x', tools, 'Bot')).toBeUndefined();
    expect(matchTool('service_account_1', tools, 'User')).toBeUndefined();
  });
  it('does not match a disabled tool, and leaves the input list unchanged', () => {
    expect(matchTool('service_account_1', tools.map((t) => ({ ...t, enabled: false })), 'Bot')).toBeUndefined();
    expect(DEFAULT_TOOLS.every((t) => t.accounts === undefined)).toBe(true);
    expect(withGitlabAccounts(DEFAULT_TOOLS, [])).toBe(DEFAULT_TOOLS);
  });
});
