import { describe, expect, it } from 'vitest';
import { parseFinding } from './parser';
import noTypeSeverity from '../tests/fixtures/no-type-severity.json';
import inline from '../tests/fixtures/inline-with-replies.json';

describe('parseFinding', () => {
  it('extracts type and severity', () => {
    expect(parseFinding(inline[0].body)).toEqual({ type: 'sast', severity: 'high' });
  });
  it('returns unknown without throwing', () => {
    expect(parseFinding(noTypeSeverity[0].body)).toEqual({ type: 'unknown', severity: 'unknown' });
    expect(parseFinding(undefined as unknown as string)).toEqual({
      type: 'unknown',
      severity: 'unknown',
    });
  });
  it('uses configurable rules and ignores invalid regexes', () => {
    const rules = {
      types: [{ value: 'x', pattern: '(' }, { value: 'custom', pattern: 'foo' }],
      severities: [{ value: 'low' as const, pattern: 'bar' }],
    };
    expect(parseFinding('FOO bar', rules)).toEqual({ type: 'custom', severity: 'low' });
  });
});
