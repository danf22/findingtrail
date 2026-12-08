/**
 * Single place where the Cognito MFA mode is decided.
 *
 * PENDING DECISION (judge access): document TOTP for the demo account
 * or relax MFA in demo mode only. Until decided, MFA is REQUIRED.
 * Changing the mode requires editing only this file.
 */
export const MFA_MODE: 'REQUIRED' | 'OPTIONAL' | 'OFF' = 'REQUIRED';
