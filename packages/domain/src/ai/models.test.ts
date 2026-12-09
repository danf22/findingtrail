import { describe, expect, it } from 'vitest';
import { AI_MODELS, DEFAULT_AI_MAX_TOKENS, DEFAULT_AI_MODEL_ID, clampMaxTokens, effectiveMaxTokens, isAllowedModel, resolveModelId } from './models';

describe('ai models', () => {
  it('has 14 unique ids and Ergo as default', () => {
    expect(AI_MODELS).toHaveLength(14);
    expect(new Set(AI_MODELS.map((m) => m.id)).size).toBe(14);
    expect(DEFAULT_AI_MODEL_ID).toBe('us.amazon.ergo-1.0');
    expect(AI_MODELS.find((m) => m.id === DEFAULT_AI_MODEL_ID)?.label).toBe('Amazon Ergo 1.0');
  });
  it('resolves unknown ids to the default', () => {
    expect(isAllowedModel('us.amazon.nova-pro-v1:0')).toBe(true);
    expect(isAllowedModel('anthropic.evil')).toBe(false);
    expect(resolveModelId('us.amazon.nova-pro-v1:0')).toBe('us.amazon.nova-pro-v1:0');
    expect(resolveModelId('nope')).toBe(DEFAULT_AI_MODEL_ID);
    expect(resolveModelId(null)).toBe(DEFAULT_AI_MODEL_ID);
  });
  it('clamps max tokens and raises the floor for Ergo only', () => {
    expect(clampMaxTokens(10)).toBe(256);
    expect(clampMaxTokens(99999)).toBe(16000);
    expect(clampMaxTokens('x')).toBe(DEFAULT_AI_MAX_TOKENS);
    expect(effectiveMaxTokens('us.amazon.ergo-1.0', 1000)).toBe(8192);
    expect(effectiveMaxTokens('us.amazon.ergo-1.0', 12000)).toBe(12000);
    expect(effectiveMaxTokens('us.amazon.nova-pro-v1:0', 1000)).toBe(1000);
  });
});
