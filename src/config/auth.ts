/**
 * Sign-in policy. This is the only place that holds the MFA setting and the judge-access decision.
 *
 * MFA_POLICY
 *   'required': a signed-in user whose two-factor is not enabled is forced through TOTP enrollment before the app opens.
 *   'optional' / 'off': enrollment is not forced (only for local experiments; not used in production).
 *
 * JUDGE_ACCESS: judges create their own account with an @amazon.com address and sign in without MFA. whoami() reports
 * @amazon.com addresses as exempt, and such an account reads data only after its email is verified
 * (migration 20260114000000_amazon_signup.sql). An admin can still exempt one account in public.mfa_exempt_users.
 * The database never exempts an admin; every other account must enroll TOTP.
 */
export const MFA_POLICY: 'required' | 'optional' | 'off' = 'required';
export const JUDGE_ACCESS = 'amazon-self-sign-up-without-mfa' as const;
