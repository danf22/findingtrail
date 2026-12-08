/**
 * Sign-in policy. This is the only place that holds the MFA setting and the pending judge-access decision.
 *
 * MFA_POLICY
 *   'required': a signed-in user whose two-factor is not enabled is forced through TOTP enrollment before the app opens.
 *   'optional' / 'off': enrollment is not forced (only for local experiments; not used in production).
 *
 * JUDGE_ACCESS is still undecided. Open options:
 *   (a) Publish a demo user, password and TOTP secret in the README.
 *   (b) A demo account without MFA while every other account requires it (relax the sign-in gate in a new
 *       migration and set MFA_POLICY accordingly).
 *   (c) Judges self-register and set up MFA (needs emailAndPassword.disableSignUp=false in amplify.jsonc).
 *
 * Nothing is implemented for (a), (b) or (c). MFA stays mandatory and sign-up stays closed.
 */
export const MFA_POLICY: 'required' | 'optional' | 'off' = 'required';

export const JUDGE_ACCESS: 'pending-decision' = 'pending-decision';
