import { describe, expect, it } from 'vitest';
import { DEFAULT_PARSER_RULES } from './parser';
import { DEFAULT_TOOLS, isPullRequestTool, matchTool, resolveTools, type ToolConfig } from './tools';
describe('matchTool', () => {
  it('matches each observed login to its tool (dependabot is disabled by default)', () => {
    const id = (login: string) => matchTool(login, DEFAULT_TOOLS, 'Bot')?.id;
    expect(id('aikido-pr-checks[bot]')).toBe('aikido');
    for (const login of ['snyk-io[bot]', 'snyk-bot', 'snyk-io']) expect(id(login)).toBe('snyk');
    for (const login of ['wiz-152e361169[bot]', 'wiz-demo-tenant-app[bot]', 'wiz4wiz[bot]', 'mrichardson-wiz-github[bot]']) {
      expect(id(login)).toBe('wiz');
    }
    expect(id('sonarqubecloud[bot]')).toBe('sonarqube');
    expect(id('sonarcloud[bot]')).toBe('sonarqube');
    expect(id('dependabot[bot]')).toBeUndefined();
    expect(id('renovate[bot]')).toBeUndefined();
    expect(id('wiz-fan')).toBeUndefined();
    // Anchored defaults: a login that merely contains a scanner name is not that scanner.
    for (const login of ['not-aikido', 'my-aikido-fork[bot]', 'evil-sonarcloud', 'snyk-clone[bot]', 'fakewiz[bot]x']) expect(id(login)).toBeUndefined();
  });
  it('requires a bot author: a human with a scanner login never matches', () => {
    expect(matchTool('aikido-security', DEFAULT_TOOLS, 'User')).toBeUndefined();
    expect(matchTool('snyk-io', DEFAULT_TOOLS, 'User')).toBeUndefined();
    expect(matchTool('aikido-security', DEFAULT_TOOLS, 'Bot')?.id).toBe('aikido');
    expect(matchTool('aikido-security[bot]', DEFAULT_TOOLS, 'User')?.id).toBe('aikido');
  });
  it('only enabled tools match, first match wins, invalid regex falls back to includes', () => {
    const tools: ToolConfig[] = [
      { ...DEFAULT_TOOLS[1]!, enabled: false },
      { ...DEFAULT_TOOLS[0]!, id: 'a', botPattern: '(broken' },
      { ...DEFAULT_TOOLS[0]!, id: 'b', botPattern: 'x' },
    ];
    expect(matchTool('snyk-io[bot]', tools, 'Bot')).toBeUndefined();
    expect(matchTool('Foo(BROKEN[bot]', tools, 'Bot')?.id).toBe('a');
    expect(matchTool('x', tools, 'Bot')?.id).toBe('b');
    expect(matchTool('dependabot[bot]', [{ ...DEFAULT_TOOLS[4]!, enabled: true }], 'Bot')?.id).toBe('dependabot');
  });
});
describe('resolveTools', () => {
  it('null or invalid stored values give the defaults', () => {
    expect(resolveTools(null)).toEqual(DEFAULT_TOOLS);
    expect(resolveTools('x')).toEqual(DEFAULT_TOOLS);
    expect(resolveTools([{ id: 1 }, null, 'x'])).toEqual(DEFAULT_TOOLS);
  });
  it('maps the legacy bot pattern and rules onto aikido', () => {
    const rules = { types: [{ value: 'secrets', pattern: 'x' }], severities: [] };
    const tools = resolveTools(null, '^sec-', rules);
    expect(tools.find((t) => t.id === 'aikido')).toMatchObject({ botPattern: '^sec-', rules });
    expect(resolveTools(null, '', null)).toEqual(DEFAULT_TOOLS);
  });
  it('keeps stored tools (order and edits) and appends the defaults that are missing', () => {
    const snyk = { ...DEFAULT_TOOLS[1]!, enabled: false, botPattern: 'my-snyk' };
    const custom: ToolConfig = { id: 'custom', name: 'Custom', botPattern: 'cust', enabled: true, verified: false, rules: DEFAULT_PARSER_RULES };
    const tools = resolveTools([custom, snyk, { ...snyk }], 'legacy');
    expect(tools.map((t) => t.id)).toEqual(['custom', 'snyk', 'aikido', 'wiz', 'sonarqube', 'dependabot', 'continuum']);
    expect(tools[1]).toEqual(snyk);
    expect(tools[2]!.botPattern).toBe('legacy');
  });
  it('a stored aikido tool wins over the legacy values', () => {
    const stored = [{ ...DEFAULT_TOOLS[0]!, botPattern: 'stored' }];
    expect(resolveTools(stored, 'legacy')[0]!.botPattern).toBe('stored');
  });
});
describe('AWS Continuum tool', () => {
  it('is the sixth default tool, enabled, and matches only the anchored bot login', () => {
    expect(DEFAULT_TOOLS).toHaveLength(6);
    expect(DEFAULT_TOOLS[5]).toMatchObject({ id: 'continuum', name: 'AWS Continuum', enabled: true });
    expect(matchTool('aws-continuum[bot]', DEFAULT_TOOLS, 'Bot')?.id).toBe('continuum');
    expect(matchTool('continuum-beta-iad[bot]', DEFAULT_TOOLS, 'Bot')?.id).toBe('continuum');
    expect(matchTool('aws-continuum', DEFAULT_TOOLS, 'User')).toBeUndefined();
    expect(matchTool('my-aws-continuum-bot[bot]', DEFAULT_TOOLS, 'Bot')).toBeUndefined();
    expect(matchTool('x-aws-continuum[bot]', DEFAULT_TOOLS, 'Bot')).toBeUndefined();
  });
  it('resolveTools appends it to a stored five-tool list', () => {
    const tools = resolveTools(DEFAULT_TOOLS.slice(0, 5));
    expect(tools.map((t) => t.id)).toEqual(['aikido', 'snyk', 'wiz', 'sonarqube', 'dependabot', 'continuum']);
    expect(tools[5]!.enabled).toBe(true);
  });
  it('is the only pull-request level tool', () => {
    expect(isPullRequestTool('continuum')).toBe(true);
    expect(isPullRequestTool('dependabot')).toBe(false);
  });
});
