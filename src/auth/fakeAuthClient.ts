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
}

/** In-memory AuthClientLike for tests: valid TOTP is '123456', valid backup code is 'BACKUP-1'. */
export function createFakeAuthClient(users: FakeUser[], opts: { restoredSession?: { twoFactorEnabled?: boolean } } = {}) {
  let pending: FakeUser | null = null;
  let current: FakeUser | null = null;
  let enrolling: FakeUser | null = null;
  const calls: string[] = [];
  const session = (u: FakeUser) => ({ user: { twoFactorEnabled: u.mfa } });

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
    },
    async rpc(fn) {
      calls.push(`rpc:${fn}`);
      return { data: { is_admin: current?.admin === true, is_auditor: current?.auditor === true && current?.admin !== true, mfa_exempt: current?.mfaExempt === true && current?.admin !== true }, error: null };
    },
  };
  return { client, calls };
}
