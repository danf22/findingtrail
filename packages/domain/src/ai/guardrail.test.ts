import { describe, expect, it } from 'vitest';
import {
  GUARDRAIL_ASSISTANT_BLOCKED_TEXT,
  GUARDRAIL_BLOCKED_INPUT_MESSAGE,
  GUARDRAIL_BLOCKED_OUTPUT_MESSAGE,
  GUARDRAIL_TOOL_WITHHELD_TEXT,
  addPolicies,
  detectGuardrailBlock,
  emptyGuardrailStats,
  hasGuardrailActivity,
  parseGuardrailStats,
} from './guardrail';

describe('guardrail constants', () => {
  it('are yaml-plain-scalar safe and within limits', () => {
    for (const m of [GUARDRAIL_BLOCKED_INPUT_MESSAGE, GUARDRAIL_BLOCKED_OUTPUT_MESSAGE]) {
      expect(m.length).toBeLessThanOrEqual(500);
      expect(m).not.toMatch(/[:'"\n#]/);
    }
    expect(GUARDRAIL_ASSISTANT_BLOCKED_TEXT.length).toBeLessThanOrEqual(200);
    expect(GUARDRAIL_BLOCKED_INPUT_MESSAGE.slice(0, 30)).not.toBe(GUARDRAIL_BLOCKED_OUTPUT_MESSAGE.slice(0, 30));
    expect(GUARDRAIL_TOOL_WITHHELD_TEXT).toBe('[This tool result was withheld by the guardrail]');
  });
});

describe('detectGuardrailBlock', () => {
  it('detects input and output blocks', () => {
    expect(detectGuardrailBlock(GUARDRAIL_BLOCKED_INPUT_MESSAGE)).toBe('input');
    expect(detectGuardrailBlock(GUARDRAIL_BLOCKED_OUTPUT_MESSAGE)).toBe('output');
  });
  it('returns null for ordinary text', () => {
    expect(detectGuardrailBlock('Here is your answer.')).toBeNull();
    expect(detectGuardrailBlock('')).toBeNull();
  });
  it('finds a message embedded in longer text', () => {
    expect(detectGuardrailBlock(`Sorry. ${GUARDRAIL_BLOCKED_OUTPUT_MESSAGE} Bye.`)).toBe('output');
  });
});

describe('parseGuardrailStats', () => {
  it('rejects garbage', () => {
    for (const v of [null, undefined, 3, 'x', [], { blockedInput: -1 }, { masked: Infinity }, { masked: '1' }, { policies: [] }, { policies: { prompt_attack: -2 } }]) {
      expect(parseGuardrailStats(v)).toBeNull();
    }
  });
  it('fills missing fields and drops unknown policy keys', () => {
    expect(parseGuardrailStats({ blockedInput: 2, policies: { prompt_attack: 1, bogus: 5 } })).toEqual({
      blockedInput: 2,
      blockedOutput: 0,
      masked: 0,
      toolResultsWithheld: 0,
      policies: { prompt_attack: 1 },
    });
  });
  it('accepts a valid object', () => {
    const s = { blockedInput: 1, blockedOutput: 2, masked: 3, toolResultsWithheld: 4, policies: { denied_topic: 2, unknown: 1 } };
    expect(parseGuardrailStats(s)).toEqual(s);
  });
});

describe('addPolicies and activity', () => {
  it('counts each policy', () => {
    const s = emptyGuardrailStats();
    expect(hasGuardrailActivity(s)).toBe(false);
    addPolicies(s, ['prompt_attack', 'prompt_attack', 'word']);
    expect(s.policies).toEqual({ prompt_attack: 2, word: 1 });
    s.masked = 1;
    expect(hasGuardrailActivity(s)).toBe(true);
  });
});
