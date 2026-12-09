import { describe, expect, it } from 'vitest';
import { guardrailSummary, runErrorLabel } from './guardrailLabels';

describe('runErrorLabel', () => {
  it('maps the guardrail code and keeps other codes unchanged', () => {
    expect(runErrorLabel('guardrail_intervened')).toBe('Blocked by guardrail');
    expect(runErrorLabel('throttled')).toBe('throttled');
    expect(runErrorLabel(null)).toBe('');
  });
});
describe('guardrailSummary', () => {
  it('summarizes counts', () => {
    expect(guardrailSummary({ guardrail: { blockedInput: 1, blockedOutput: 1, masked: 1 } })).toBe('2 blocked, 1 masked');
    expect(guardrailSummary({ guardrail: { toolResultsWithheld: 3 } })).toBe('3 withheld');
  });
  it('returns null without activity or with invalid data', () => {
    expect(guardrailSummary({})).toBeNull();
    expect(guardrailSummary(undefined)).toBeNull();
    expect(guardrailSummary({ guardrail: { blockedInput: 0 } })).toBeNull();
    expect(guardrailSummary({ guardrail: { blockedInput: 'x' } })).toBeNull();
  });
});
