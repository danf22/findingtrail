import type { AuthClientLike } from './authClient';

type Err = { code?: string; status?: number; retryAfter?: number } | null;
function ok<T>(data: T) { return { data, error: null as Err }; }
const bad = (error: NonNullable<Err>) => ({ data: null, error });

export interface FakeUser {
  email: string;
  password: string;
  mfa: boolean;
  admin?: boolean;
  /** Read-only admin (ignored for admins, like the database). */
  auditor?: boolean;
  /** Listed in public.mfa_exempt_users (ignored for admins, like the database). */
  mfaExempt?: boolean;
  /** Set to make signIn answer with this error. */
  signInError?: NonNullable<Err>;
  name?: string;
  /** Email verified (whoami can_read for @amazon.com addresses that are not members). */
  verified?: boolean;
  /** Not in public.members: reads only as a verified @amazon.com address. Accounts default to members. */
  member?: boolean;
}
const allowed = (email: string, extra: string[]) => {
  const e = email.toLowerCase();
  return [...extra, '@amazon.com'].some((d) => e.endsWith(d) && e.indexOf('@') === e.length - d.length);
};

/** In-memory AuthClientLike for tests: valid TOTP is '123456', valid backup code is 'BACKUP-1'. */
export function createFakeAuthClient(
  users: FakeUser[],
  opts: { restoredSession?: { twoFactorEnabled?: boolean }; /** Sign-up domains added in the database, besides @amazon.com. */ extraDomains?: string[] } = {},
) {
  const extra = opts.extraDomains ?? [];
  const isAmazon = (email: string) => allowed(email, extra);
  let pending: FakeUser | null = null;
  let current: FakeUser | null = null;
  let enrolling: FakeUser | null = null;
  const calls: string[] = [];
  const session = (u: FakeUser) => ({ user: { twoFactorEnabled: u.mfa, email: u.email } });

  const client: AuthClientLike = {
    auth: {
      signIn: {
        async email({ email, password }) {
          calls.push('signIn');
          const u = users.find((x) => x.email === email);
          if (u?.signInError) return bad(u.signInError);
          if (!u || u.password !== password) return bad({ code: 'INVALID_EMAIL_OR_PASSWORD', status: 401 });
          if (u.mfa) {
            pending = u;
            return ok({ twoFactorRedirect: true, session: null, user: null });
          }
          current = u;
          return ok({ user: { twoFactorEnabled: false }, session: session(u) });
        },
      },
      twoFactor: {
        async enable({ password }) {
          calls.push('enable');
          if (!current || current.password !== password) return bad({ code: 'INVALID_PASSWORD', status: 400 });
          enrolling = current;
          return ok({ totpURI: 'otpauth://totp/Test:a@b.c?secret=JBSWY3DPEHPK3PXP&issuer=Test', backupCodes: Array.from({ length: 10 }, (_, i) => `BACKUP-${i + 1}`) });
        },
        async verifyTotp({ code }) {
          calls.push('verifyTotp');
          if (code !== '123456') return bad({ code: 'INVALID_CODE', status: 400 });
          if (pending) {
            current = pending;
            pending = null;
          } else if (enrolling) {
            enrolling.mfa = true;
            enrolling = null;
          }
          return ok({ session: current ? session(current) : null });
        },
        async verifyBackupCode({ code }) {
          calls.push('verifyBackupCode');
          if (code !== 'BACKUP-1') return bad({ code: 'INVALID_BACKUP_CODE', status: 400 });
          current = pending;
          pending = null;
          return ok({ session: current ? session(current) : null });
        },
      },
      async getSession() {
        if (opts.restoredSession) return ok({ session: { user: opts.restoredSession } });
        return ok({ session: current ? session(current) : null });
      },
      async signOut() {
        current = null;
        pending = null;
      },
      signUp: {
        async email({ email, password, name }) {
          calls.push('signUp');
          if (users.some((x) => x.email === email)) return bad({ code: 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL', status: 422 });
          const u: FakeUser = { email, password, mfa: false, name, verified: false };
          users.push(u);
          current = u;
          return ok({ user: { twoFactorEnabled: false, email }, session: session(u) });
        },
      },
      async resendVerificationEmail({ email }) {
        calls.push(`resend:${email}`);
        return ok({ status: true });
      },
    },
    async rpc(fn, args) {
      calls.push(`rpc:${fn}`);
      if (fn === 'signup_email_allowed') return { data: allowed(String(args?.p_email ?? ''), extra), error: null };
      // Mirrors public.whoami(): members read; other accounts read only as a verified @amazon.com address.
      const u = current;
      const amazon = !!u && isAmazon(u.email);
      const amazonVerified = amazon && u?.verified === true;
      const member = !!u && u.member !== false && u.verified === undefined;
      // A restored session (no sign-in in this test) stands for an existing member account.
      const restored = !u && opts.restoredSession !== undefined;
      return {
        data: {
          is_admin: u?.admin === true,
          is_auditor: (u?.auditor === true || amazonVerified) && u?.admin !== true,
          can_read: restored || (!!u && (member || amazonVerified)),
          amazon_email: amazon,
          // Like the database since every account must use MFA: only an admin-listed row exempts, never for admins.
          mfa_exempt: u?.mfaExempt === true && u?.admin !== true,
        },
        error: null,
      };
    },
  };
  return { client, calls };
}
