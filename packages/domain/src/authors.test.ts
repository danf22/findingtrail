import { describe, expect, it } from 'vitest';
import { classifyAuthor } from './authors';

describe('classifyAuthor', () => {
  it('detects Aikido case-insensitively', () => {
    expect(classifyAuthor('Aikido-Security[bot]', 'Bot')).toBe('aikido');
    expect(classifyAuthor('aikido', 'User')).toBe('aikido');
  });
  it('a Bot or [bot] that is not Aikido is other_bot', () => {
    expect(classifyAuthor('renovate', 'Bot')).toBe('other_bot');
    expect(classifyAuthor('dependabot[bot]', 'User')).toBe('other_bot');
  });
  it('classifies the Aikido PR bots as aikido and dependabot as other_bot with the default pattern', () => {
    for (const login of ['aikido-pr-checks[bot]', 'aikido-pr-checks-us[bot]', 'aikido-autofix-us[bot]']) {
      expect(classifyAuthor(login, 'Bot')).toBe('aikido');
    }
    expect(classifyAuthor('dependabot[bot]', 'Bot')).toBe('other_bot');
  });
  it('a human user is dev', () => {
    expect(classifyAuthor('dev-ana', 'User')).toBe('dev');
  });
  it('accepts a configurable and an invalid pattern (literal match) without throwing', () => {
    expect(classifyAuthor('sec-scanner', 'Bot', '^sec-')).toBe('aikido');
    expect(classifyAuthor('x(aikido', 'User', '(aikido')).toBe('aikido');
  });
});
