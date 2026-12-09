import { describe, expect, it } from 'vitest';
import { extractJson, parseClassificationOutput, parseInsightsOutput } from './validate';

describe('extractJson', () => {
  it('reads fenced and prose-wrapped JSON', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Sure! Here it is: {"a":{"b":"}"}} hope that helps')).toEqual({ a: { b: '}' } });
  });
  it('returns null on garbage without throwing', () => {
    for (const v of ['', 'no json', '{"a":', '[1,2]', null, undefined, 42]) expect(extractJson(v)).toBeNull();
  });
});

describe('parseClassificationOutput', () => {
  it('keeps valid entries, clamps confidence, drops unknown ids and labels', () => {
    const text = JSON.stringify({
      classifications: [
        { id: 't1', label: 'fixed', confidence: 1.7 },
        { id: 't2', label: 'false_positive', confidence: -3 },
        { id: 'ghost', label: 'fixed', confidence: 0.5 },
        { id: 't3', label: 'weird', confidence: 0.5 },
        { id: 't4', label: 'question', confidence: 'abc' },
      ],
    });
    const m = parseClassificationOutput(text, ['t1', 't2', 't3', 't4']);
    expect([...m.keys()]).toEqual(['t1', 't2', 't4']);
    expect(m.get('t1')).toEqual({ label: 'fixed', confidence: 1 });
    expect(m.get('t2')?.confidence).toBe(0);
    expect(m.get('t4')?.confidence).toBe(0);
  });
  it('returns an empty map on garbage', () => {
    expect(parseClassificationOutput('nope', ['a']).size).toBe(0);
    expect(parseClassificationOutput('{"classifications":5}', ['a']).size).toBe(0);
  });
});

describe('parseInsightsOutput', () => {
  const allowed = { tools: ['aikido', 'snyk'], logins: ['ana'] };
  it('drops unknown tools and logins, clips strings, caps arrays', () => {
    const text = `Here: ${JSON.stringify({
      summary: 'x'.repeat(5000),
      tools: [
        { tool: 'aikido', effectiveness: 'high', noise: 'y'.repeat(2000), strengths: Array(20).fill('s'), autofixAcceptance: null },
        { tool: 'evil', effectiveness: 'high' },
        { tool: 'snyk', effectiveness: 'bogus' },
      ],
      comparison: { ranking: [{ tool: 'snyk', rationale: 'r' }, { tool: 'evil', rationale: 'r' }], notes: 'n' },
      developers: [{ login: 'ana', summary: 's' }, { login: 'bob', summary: 's' }],
      recommendations: ['a', 3, 'b'],
    })}`;
    const r = parseInsightsOutput(text, allowed)!;
    expect(r.summary).toHaveLength(1500);
    expect(r.tools.map((t) => t.tool)).toEqual(['aikido', 'snyk']);
    expect(r.tools[0].noise).toHaveLength(600);
    expect(r.tools[0].strengths).toHaveLength(8);
    expect(r.tools[1].effectiveness).toBe('insufficient_data');
    expect(r.comparison.ranking).toEqual([{ tool: 'snyk', rationale: 'r' }]);
    expect(r.developers).toEqual([{ login: 'ana', summary: 's' }]);
    expect(r.recommendations).toEqual(['a', 'b']);
  });
  it('returns null when nothing usable remains', () => {
    expect(parseInsightsOutput('garbage', allowed)).toBeNull();
    expect(parseInsightsOutput('{"tools":[{"tool":"evil"}]}', allowed)).toBeNull();
    expect(parseInsightsOutput(undefined, allowed)).toBeNull();
  });
});
