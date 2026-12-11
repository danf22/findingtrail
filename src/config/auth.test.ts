import { describe, expect, it } from 'vitest';
import { JUDGE_ACCESS, MFA_POLICY } from './auth';

describe('auth policy', () => {
  it('keeps MFA mandatory and the judge access decision open', () => {
    expect(MFA_POLICY).toBe('required');
    expect(JUDGE_ACCESS).toBe('amazon-self-sign-up-without-mfa');
  });
});
