/**
 * Sign-in policy. This is the only place that holds the MFA setting and the pending judge-access decision.
 *
 * MFA_POLICY
 *   'required': a signed-in user whose two-factor is not enabled is forced through TOTP enrollment before the app opens.
 *   'optional' / 'off': enrollment is not forced (only for local experiments; not used in production).
 *
 * JUDGE_ACCESS: option (b). A read-only demo account signs in without MFA. The exemption is stored only in
 * public.mfa_exempt_users (migration 20260107000000_mfa_exempt_demo.sql), written by an admin with SQL, and the
 * database never grants it to an admin. Every other account must enroll TOTP. Sign-up stays closed.
 */
export const MFA_POLICY: 'required' | 'optional' | 'off' = 'required';
export const JUDGE_ACCESS = 'demo-account-without-mfa' as const;
