import { describe, expect, it } from 'vitest';
import { DEFAULT_PARSER_RULES } from './parser';
import { DEFAULT_TOOLS, matchTool, resolveTools, type ToolConfig } from './tools';
describe('matchTool', () => {
  it('matches each observed login to its tool (dependabot is disabled by default)', () => {
    const id = (login: string) => matchTool(login, DEFAULT_TOOLS)?.id;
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
  });
  it('only enabled tools match, first match wins, invalid regex falls back to includes', () => {
    const tools: ToolConfig[] = [
      { ...DEFAULT_TOOLS[1]!, enabled: false },
      { ...DEFAULT_TOOLS[0]!, id: 'a', botPattern: '(broken' },
      { ...DEFAULT_TOOLS[0]!, id: 'b', botPattern: 'x' },
    ];
    expect(matchTool('snyk-io[bot]', tools)).toBeUndefined();
    expect(matchTool('Foo(BROKEN[bot]', tools)?.id).toBe('a');
    expect(matchTool('x', tools)?.id).toBe('b');
    expect(matchTool('dependabot[bot]', [{ ...DEFAULT_TOOLS[4]!, enabled: true }])?.id).toBe('dependabot');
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
    expect(tools.map((t) => t.id)).toEqual(['custom', 'snyk', 'aikido', 'wiz', 'sonarqube', 'dependabot']);
    expect(tools[1]).toEqual(snyk);
    expect(tools[2]!.botPattern).toBe('legacy');
  });
  it('a stored aikido tool wins over the legacy values', () => {
    const stored = [{ ...DEFAULT_TOOLS[0]!, botPattern: 'stored' }];
    expect(resolveTools(stored, 'legacy')[0]!.botPattern).toBe('stored');
  });
});
