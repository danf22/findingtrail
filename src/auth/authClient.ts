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
  };
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
}

export type StepResult =
  | { kind: 'signed-in'; role: Role }
  | { kind: 'needs-totp' }
  | { kind: 'needs-enrollment' }
  | { kind: 'error'; code: AuthErrorCode; message: string };

export type EnrollStart =
  | { kind: 'ok'; totpUri: string; backupCodes: string[] }
  | { kind: 'error'; code: AuthErrorCode; message: string };

export type SessionState =
  | { kind: 'signed-out' }
  | { kind: 'needs-enrollment' }
  | { kind: 'signed-in'; role: Role };

export const SESSION_EXPIRED_MESSAGE = 'Your session expired. Sign in again.';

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
  if (error?.status === 400 || error?.status === 401 || raw === 'INVALID_EMAIL_OR_PASSWORD' || raw === 'INVALID_PASSWORD' || raw === 'INVALID_CREDENTIALS') {
    return { code: 'invalid-credentials', message: 'Invalid email or password.' };
  }
  return { code: 'unknown', message: 'Something went wrong. Try again.' };
}

const fail = (error: SdkError | null | undefined) => ({ kind: 'error' as const, ...describeError(error) });

/** Small state machine over the SDK client: password -> TOTP/backup code -> forced MFA enrollment. */
export function createAuthApi(client: AuthClientLike) {
  const { auth } = client;

  async function whoami(): Promise<{ is_admin?: unknown; is_auditor?: unknown; mfa_exempt?: unknown } | null> {
    try {
      const { data, error } = await client.rpc('whoami');
      if (error) return null;
      return ((Array.isArray(data) ? data[0] : data) as { is_admin?: unknown; is_auditor?: unknown; mfa_exempt?: unknown } | null) ?? null;
    } catch {
      return null;
    }
  }
  async function role(): Promise<Role> {
    const who = await whoami();
    if (who?.is_admin === true) return 'admin';
    return who?.is_auditor === true ? 'auditor' : 'viewer';
  }
  async function complete(): Promise<StepResult> {
    return { kind: 'signed-in', role: await role() };
  }

  /**
   * A session exists; decide whether the user may pass. Two-factor must be enabled, except for the read-only
   * demo account that an admin listed in public.mfa_exempt_users (the database never exempts an admin).
   */
  async function gate(user: SdkUser | null | undefined): Promise<'ok' | 'enroll'> {
    if (MFA_POLICY !== 'required') return 'ok';
    if (user?.twoFactorEnabled === true) return 'ok';
    return (await whoami())?.mfa_exempt === true ? 'ok' : 'enroll';
  }

  return {
    async signIn(email: string, password: string): Promise<StepResult> {
      const { data, error } = await auth.signIn.email({ email, password });
      if (error || !data) return fail(error);
      if (data.twoFactorRedirect) return { kind: 'needs-totp' };
      if (!data.session) return fail(null);
      return (await gate(data.user ?? data.session.user)) === 'ok' ? complete() : { kind: 'needs-enrollment' };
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

    /** Restores a session on page load. Without a confirmed second factor the app stays closed. */
    async session(): Promise<SessionState> {
      try {
        const { data } = await auth.getSession();
        const session = data?.session;
        if (!session) return { kind: 'signed-out' };
        if ((await gate(session.user)) === 'ok') return { kind: 'signed-in', role: await role() };
        return { kind: 'needs-enrollment' };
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
