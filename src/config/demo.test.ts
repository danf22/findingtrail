import { describe, expect, it } from 'vitest';
import { isDemoMode } from './demo';

describe('isDemoMode', () => {
  it('is true only when demoMode === true', () => {
    expect(isDemoMode({ demoMode: true })).toBe(true);
    expect(isDemoMode({ demoMode: false })).toBe(false);
    expect(isDemoMode({})).toBe(false);
    expect(isDemoMode(null)).toBe(false);
    expect(isDemoMode(undefined)).toBe(false);
  });
});
