import { describe, expect, it } from 'vitest';
import { classifyAuthor, toResolverKind } from './authors';
import { DEFAULT_TOOLS } from './tools';

describe('classifyAuthor', () => {
  it('detects Aikido case-insensitively', () => {
    expect(classifyAuthor('Aikido-Security[bot]', 'Bot')).toBe('aikido');
    expect(classifyAuthor('aikido', 'Bot')).toBe('aikido');
    // A human whose login matches a scanner is a dev, not the scanner.
    expect(classifyAuthor('aikido', 'User')).toBe('dev');
    expect(classifyAuthor('aikido-security', 'User')).toBe('dev');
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
    expect(classifyAuthor('x(aikido', 'Bot', '(aikido')).toBe('aikido');
  });
  it('classifies each observed scanner login as the generic scanner-bot role', () => {
    for (const login of ['snyk-io[bot]', 'snyk-bot', 'wiz-152e361169[bot]', 'wiz-demo-tenant-app[bot]', 'wiz4wiz[bot]', 'mrichardson-wiz-github[bot]', 'sonarqubecloud[bot]']) {
      expect(classifyAuthor(login, 'Bot')).toBe('aikido');
    }
  });
  it('dependabot is a scanner only when its tool is enabled; unknown bots stay other_bot', () => {
    const tools = DEFAULT_TOOLS.map((t) => ({ ...t, enabled: true }));
    expect(classifyAuthor('dependabot[bot]', 'Bot', tools)).toBe('aikido');
    expect(classifyAuthor('renovate[bot]', 'Bot', tools)).toBe('other_bot');
    expect(classifyAuthor('codecov[bot]', 'Bot')).toBe('other_bot');
    expect(classifyAuthor('snyk-io[bot]', 'Bot', 'aikido')).toBe('other_bot');
    expect(classifyAuthor('dev-snyk', 'User')).toBe('dev');
  });
  it('classifies only the Continuum bot as a scanner', () => {
    expect(classifyAuthor('aws-continuum[bot]', 'Bot')).toBe('aikido');
    expect(classifyAuthor('aws-continuum', 'User')).toBe('dev');
    expect(classifyAuthor('my-aws-continuum-bot', 'User')).toBe('dev');
    expect(classifyAuthor('x-aws-continuum[bot]', 'Bot')).toBe('other_bot');
  });
  it('classifies the Continuum beta bot as a scanner and nothing that only resembles it', () => {
    expect(classifyAuthor('continuum-beta-iad[bot]', 'Bot')).toBe('aikido');
    expect(classifyAuthor('continuum-beta-iad', 'User')).toBe('dev');
    expect(classifyAuthor('x-continuum-beta-iad[bot]', 'Bot')).toBe('other_bot');
    expect(classifyAuthor('continuum-beta-[bot]', 'Bot')).toBe('other_bot');
  });
});

describe('toResolverKind', () => {
  it('maps bots to aikido and humans, including legacy dev, to person', () => {
    expect(toResolverKind('aikido')).toBe('aikido');
    expect(toResolverKind('other_bot')).toBe('aikido');
    expect(toResolverKind('person')).toBe('person');
    expect(toResolverKind('dev')).toBe('person');
    expect(toResolverKind(null)).toBeNull();
  });
});
