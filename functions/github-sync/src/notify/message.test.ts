import { describe, expect, it } from 'vitest';
import { buildFindingMessage, buildSummaryMessage, buildTestMessage, escapeSlack, threadLink, type FindingItem } from './message';
const item: FindingItem = { threadId: 'acme/a#1:aikido:x', tool: 'aikido', repo: 'acme/a', prNumber: 7, severity: 'critical', findingType: 'sql_injection', rules: ['new_finding', 'no_reply'] };
describe('message builder', () => {
  it('escapes & < > in the fallback text', () => {
    expect(escapeSlack('a&b<c>d')).toBe('a&amp;b&lt;c&gt;d');
    const m = buildFindingMessage({ ...item, repo: 'a<b>&c/d', findingType: '<!channel>' });
    expect(m.text).toContain('a&lt;b&gt;&amp;c/d');
    expect(m.text).not.toContain('<!channel>');
  });
  it('caps lengths and strips control characters', () => {
    const m = buildFindingMessage({ ...item, repo: `x${'y'.repeat(500)}`, findingType: 'a\nb\u0007c' });
    const json = JSON.stringify(m);
    expect(json).not.toContain('y'.repeat(101));
    expect(json).toContain('a b c');
  });
  it('lists every rule and carries only the allowed fields', () => {
    const m = buildFindingMessage(item, 'https://app.example.test/');
    const json = JSON.stringify(m);
    expect(json).toContain('New finding, No developer reply yet');
    expect(json).toContain('https://app.example.test/#/thread/acme%2Fa%231%3Aaikido%3Ax');
    expect(Object.keys(item).sort()).toEqual(['findingType', 'prNumber', 'repo', 'rules', 'severity', 'threadId', 'tool']);
  });
  it('omits the link without a valid https base', () => {
    expect(threadLink(undefined, 't')).toBeNull();
    expect(threadLink('http://app.example.test', 't')).toBeNull();
    expect(threadLink('https://app.example.test/x', 't')).toBeNull();
    expect(JSON.stringify(buildFindingMessage(item, 'javascript:alert(1)'))).not.toContain('javascript');
  });
  it('builds summary and test messages', () => {
    expect(buildSummaryMessage(3).text).toContain('3 more findings');
    expect(buildSummaryMessage(1).text).toContain('1 more finding ');
    expect(buildTestMessage().text).toContain('test message');
  });
});
