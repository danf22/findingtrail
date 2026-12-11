/**
 * Sign-in policy. This is the only place that holds the MFA setting and the judge-access decision.
 *
 * MFA_POLICY
 *   'required': a signed-in user whose two-factor is not enabled is forced through TOTP enrollment before the app opens.
 *   'optional' / 'off': enrollment is not forced (only for local experiments; not used in production).
 *
 * JUDGE_ACCESS: judges create their own account with an @amazon.com address. It reads data only after the email is
 * verified (migration 20260114000000_amazon_signup.sql), and then it must enroll TOTP like every other account
 * (migration 20260116000000_mfa_for_signups.sql). An admin can still exempt one account in public.mfa_exempt_users;
 * the database never exempts an admin.
 */
export const MFA_POLICY: 'required' | 'optional' | 'off' = 'required';
export const JUDGE_ACCESS = 'amazon-self-sign-up-with-mfa' as const;
