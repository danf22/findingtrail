import { MFA_POLICY } from '../config/auth';

/** `auditor` is a read-only admin: sees the Admin screen but cannot change or start anything. */
export type Role = 'admin' | 'auditor' | 'viewer';
export type AuthErrorCode =
  | 'invalid-credentials'
  | 'invalid-code'
  | 'invalid-backup-code'
  | 'locked'
  | 'too-many-attempts'
  | 'challenge-expired'
  | 'unknown';

interface SdkError {
  code?: string;
  message?: string;
  status?: number;
  retryAfter?: number;
}
interface SdkUser {
  twoFactorEnabled?: boolean;
  email?: string | null;
}
interface SdkSession {
  user?: SdkUser | null;
}
interface Result<T> {
  data: T | null;
  error: SdkError | null;
}

/** Subset of the SDK client (`createClient()` result) used for sign-in; allows injecting a fake. */
export interface AuthClientLike {
  auth: {
    signIn: {
      email(p: { email: string; password: string }): Promise<
        Result<{ user?: SdkUser | null; session?: SdkSession | null; twoFactorRedirect?: boolean }>
      >;
    };
    twoFactor: {
      enable(p: { password: string }): Promise<Result<{ totpURI: string; backupCodes: string[] }>>;
      verifyTotp(p: { code: string; trustDevice?: boolean }): Promise<Result<unknown>>;
      verifyBackupCode(p: { code: string; trustDevice?: boolean }): Promise<Result<unknown>>;
    };
    getSession(): Promise<Result<{ session?: SdkSession | null }>>;
    signOut(): Promise<unknown>;
    signUp: {
      email(p: { email: string; password: string; name: string; callbackURL?: string }): Promise<
        Result<{ user?: SdkUser | null; session?: SdkSession | null }>
      >;
    };
    resendVerificationEmail(p: { email: string; callbackURL?: string }): Promise<Result<unknown>>;
  };
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
}

/**
 * Signed in, but the database read gate refuses the account: an @amazon.com address that is not verified yet
 * (`amazon: true`), or an address at another domain (`amazon: false`).
 */
export interface Verification {
  kind: 'needs-verification';
  email: string;
  amazon: boolean;
}
export type StepResult =
  | { kind: 'signed-in'; role: Role }
  | { kind: 'needs-totp' }
  | { kind: 'needs-enrollment' }
  | Verification
  | { kind: 'error'; code: AuthErrorCode; message: string };

export type EnrollStart =
  | { kind: 'ok'; totpUri: string; backupCodes: string[] }
  | { kind: 'error'; code: AuthErrorCode; message: string };

export type SessionState =
  | { kind: 'signed-out' }
  | { kind: 'needs-enrollment' }
  | Verification
  | { kind: 'signed-in'; role: Role };

export const SESSION_EXPIRED_MESSAGE = 'Your session expired. Sign in again.';
/** Self sign-up is open to this domain only; the database enforces it (private.can_read). */
export const SIGN_UP_DOMAIN = '@amazon.com';
export const MIN_PASSWORD_LENGTH = 12;
/** Exact domain match, like the database: one "@", ending in @amazon.com. */
export const isSignUpEmail = (email: string) => {
  const e = email.trim().toLowerCase();
  return e.endsWith(SIGN_UP_DOMAIN) && e.indexOf('@') === e.length - SIGN_UP_DOMAIN.length && e.length > SIGN_UP_DOMAIN.length;
};
/** Where the emailed verification link lands: the site root, which exchanges the link's code for a session. */
const verifyCallback = () => (typeof window === 'undefined' ? undefined : `${window.location.origin}/`);

/** Maps a Better Auth error to an English message. Never echoes codes, passwords or server text. */
export function describeError(error: SdkError | null | undefined): { code: AuthErrorCode; message: string } {
  const raw = String(error?.code ?? '').toUpperCase();
  if (raw === 'INVALID_CODE') return { code: 'invalid-code', message: 'That code is not valid. Check your authenticator app and try again.' };
  if (raw === 'INVALID_BACKUP_CODE') return { code: 'invalid-backup-code', message: 'That backup code is not valid or was already used.' };
  if (raw === 'ACCOUNT_TEMPORARILY_LOCKED') {
    const wait = error?.retryAfter && error.retryAfter > 0 ? ` Try again in about ${Math.ceil(error.retryAfter / 60)} minute(s).` : ' Try again later.';
    return { code: 'locked', message: `Too many failed attempts. This account is temporarily locked.${wait}` };
  }
  if (raw === 'TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE') {
    return { code: 'too-many-attempts', message: 'Too many failed attempts. Sign in again to continue.' };
  }
  if (raw === 'INVALID_TWO_FACTOR_COOKIE') {
    return { code: 'challenge-expired', message: 'The verification step expired. Sign in again.' };
  }
  if (error?.status === 429 || raw === 'OVER_REQUEST_RATE_LIMIT') {
    return { code: 'locked', message: 'Too many requests. Wait a moment and try again.' };
  }
  if (raw === 'USER_ALREADY_EXISTS' || raw === 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL' || error?.status === 422) {
    return { code: 'unknown', message: 'An account with this email already exists. Sign in instead.' };
  }
  if (raw === 'PASSWORD_TOO_SHORT') return { code: 'unknown', message: `Use a password of at least ${MIN_PASSWORD_LENGTH} characters.` };
  if (raw === 'PASSWORD_TOO_LONG') return { code: 'unknown', message: 'That password is too long.' };
  if (raw === 'INVALID_EMAIL') return { code: 'unknown', message: 'Enter a valid email address.' };
  if (raw === 'EMAIL_PASSWORD_SIGN_UP_DISABLED') return { code: 'unknown', message: 'Sign-up is closed right now.' };
  if (error?.status === 0) return { code: 'unknown', message: 'Could not reach the server. Check your connection and try again.' };
  if (error?.status === 400 || error?.status === 401 || raw === 'INVALID_EMAIL_OR_PASSWORD' || raw === 'INVALID_PASSWORD' || raw === 'INVALID_CREDENTIALS') {
    return { code: 'invalid-credentials', message: 'Invalid email or password.' };
  }
  return { code: 'unknown', message: 'Something went wrong. Try again.' };
}

const fail = (error: SdkError | null | undefined) => ({ kind: 'error' as const, ...describeError(error) });

/** Small state machine over the SDK client: password -> TOTP/backup code -> forced MFA enrollment. */
export function createAuthApi(client: AuthClientLike) {
  const { auth } = client;

  type Who = { is_admin?: unknown; is_auditor?: unknown; mfa_exempt?: unknown; can_read?: unknown; amazon_email?: unknown };
  async function whoami(): Promise<Who | null> {
    try {
      const { data, error } = await client.rpc('whoami');
      if (error) return null;
      return ((Array.isArray(data) ? data[0] : data) as Who | null) ?? null;
    } catch {
      return null;
    }
  }
  const roleOf = (who: Who | null): Role => (who?.is_admin === true ? 'admin' : who?.is_auditor === true ? 'auditor' : 'viewer');
  /** Email of the session, for the verification screen. */
  async function sessionEmail(fallback = ''): Promise<string> {
    try {
      const { data } = await auth.getSession();
      return data?.session?.user?.email ?? fallback;
    } catch {
      return fallback;
    }
  }
  let lastEmail = '';
  /**
   * Whether the database accepts this address for self sign-up. The allowed domains live in the database
   * (private.signup_domains): the answer is yes or no for one address. @amazon.com is decided locally.
   * The check only spares a useless account; the read gate enforces the rule either way.
   */
  async function signUpAllowed(address: string): Promise<boolean> {
    if (isSignUpEmail(address)) return true;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) return false;
    try {
      const { data, error } = await client.rpc('signup_email_allowed', { p_email: address });
      return !error && (data === true || (Array.isArray(data) && data[0] === true));
    } catch {
      return false;
    }
  }
  /**
   * The user passed sign-in. The database decides whether they may read: `can_read: false` (another domain, or an
   * @amazon.com address not verified yet) keeps the app closed. The UI only mirrors the check; RLS enforces it.
   */
  async function complete(): Promise<StepResult> {
    const who = await whoami();
    if (who?.can_read === false) return { kind: 'needs-verification', email: await sessionEmail(lastEmail), amazon: who.amazon_email === true };
    return { kind: 'signed-in', role: roleOf(who) };
  }

  /**
   * After the password, for a user without two-factor: an account the read gate refuses (unverified sign-up)
   * confirms its email first, then enrolls TOTP. Order matters: enrollment before verification would let an
   * unconfirmed address set up MFA for an account that may never get access.
   */
  async function afterPassword(user: SdkUser | null | undefined): Promise<StepResult> {
    const who = await whoami();
    if (who?.can_read === false) return { kind: 'needs-verification', email: user?.email ?? (await sessionEmail(lastEmail)), amazon: who.amazon_email === true };
    // Two-factor must be enabled, except for an account an admin listed in public.mfa_exempt_users (never an admin).
    if (MFA_POLICY === 'required' && user?.twoFactorEnabled !== true && who?.mfa_exempt !== true) return { kind: 'needs-enrollment' };
    return { kind: 'signed-in', role: roleOf(who) };
  }

  return {
    async signIn(email: string, password: string): Promise<StepResult> {
      lastEmail = email;
      const { data, error } = await auth.signIn.email({ email, password });
      if (error || !data) return fail(error);
      if (data.twoFactorRedirect) return { kind: 'needs-totp' };
      if (!data.session) return fail(null);
      return afterPassword(data.user ?? data.session.user);
    },

    async verifyTotp(code: string): Promise<StepResult> {
      const { error } = await auth.twoFactor.verifyTotp({ code: code.trim(), trustDevice: false });
      return error ? fail(error) : complete();
    },

    async verifyBackupCode(code: string): Promise<StepResult> {
      const { error } = await auth.twoFactor.verifyBackupCode({ code: code.trim(), trustDevice: false });
      return error ? fail(error) : complete();
    },

    async enrollStart(password: string): Promise<EnrollStart> {
      const { data, error } = await auth.twoFactor.enable({ password });
      if (error || !data) return fail(error);
      return { kind: 'ok', totpUri: data.totpURI, backupCodes: data.backupCodes };
    },

    /** Verifies the first code, which arms two-factor for the account. */
    async enrollVerify(code: string): Promise<StepResult> {
      const { error } = await auth.twoFactor.verifyTotp({ code: code.trim(), trustDevice: false });
      return error ? fail(error) : complete();
    },

    /**
     * Self sign-up for @amazon.com addresses. The account is created signed in but unverified, so a verification
     * link is emailed and the app stays closed until the user opens it.
     */
    async signUp(name: string, email: string, password: string): Promise<StepResult> {
      const address = email.trim();
      if (!(await signUpAllowed(address))) return { kind: 'error', code: 'unknown', message: `This address cannot sign up. Use your ${SIGN_UP_DOMAIN} email address.` };
      if (password.length < MIN_PASSWORD_LENGTH) return { kind: 'error', code: 'unknown', message: `Use a password of at least ${MIN_PASSWORD_LENGTH} characters.` };
      lastEmail = address;
      const callbackURL = verifyCallback();
      const { data, error } = await auth.signUp.email({ email: address, password, name: name.trim() || address.split('@')[0], callbackURL });
      if (error) return fail(error);
      // With verification not required globally, sign-up does not email a link: ask for one.
      await auth.resendVerificationEmail({ email: address, callbackURL }).catch(() => undefined);
      if (!data?.session) return { kind: 'needs-verification', email: address, amazon: true };
      return afterPassword(data.user ?? data.session.user);
    },

    /** Emails the verification link again. The backend skips a repeat within 60 seconds but still answers ok. */
    async resendVerification(email: string): Promise<{ ok: boolean; message?: string }> {
      const { error } = await auth.resendVerificationEmail({ email, callbackURL: verifyCallback() });
      return error ? { ok: false, message: describeError(error).message } : { ok: true };
    },

    /** Restores a session on page load. Without a confirmed second factor the app stays closed. */
    async session(): Promise<SessionState> {
      try {
        const { data } = await auth.getSession();
        const session = data?.session;
        if (!session) return { kind: 'signed-out' };
        const r = await afterPassword(session.user);
        if (r.kind === 'needs-verification' || r.kind === 'needs-enrollment') return r;
        return { kind: 'signed-in', role: r.kind === 'signed-in' ? r.role : 'viewer' };
      } catch {
        return { kind: 'signed-out' };
      }
    },

    async signOut(): Promise<void> {
      try {
        await auth.signOut();
      } catch {
        // The local state is cleared by the caller either way.
      }
    },
  };
}

export type AuthApi = ReturnType<typeof createAuthApi>;
