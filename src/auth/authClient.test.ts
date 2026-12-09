import { describe, expect, it } from 'vitest';
import { createAuthApi, describeError } from './authClient';
import { createFakeAuthClient } from './fakeAuthClient';

const users = [
  { email: 'mfa@x.io', password: 'right-password-1', mfa: true, admin: true },
  { email: 'plain@x.io', password: 'right-password-2', mfa: false },
  { email: 'judge@x.io', password: 'right-password-4', mfa: false, mfaExempt: true },
  { email: 'exempt-admin@x.io', password: 'right-password-5', mfa: false, mfaExempt: true, admin: true },
  { email: 'auditor@x.io', password: 'right-password-6', mfa: false, mfaExempt: true, auditor: true },
  { email: 'admin-auditor@x.io', password: 'right-password-7', mfa: false, mfaExempt: true, admin: true, auditor: true },
  { email: 'locked@x.io', password: 'right-password-3', mfa: true, signInError: { code: 'ACCOUNT_TEMPORARILY_LOCKED', status: 403, retryAfter: 300 } },
];

describe('createAuthApi', () => {
  it('lets the MFA-exempt demo account in as a viewer without enrollment', async () => {
    const api = createAuthApi(createFakeAuthClient(users.map((u) => ({ ...u }))).client);
    expect(await api.signIn('judge@x.io', 'right-password-4')).toEqual({ kind: 'signed-in', role: 'viewer' });
  });
  it('lets the MFA-exempt judge account in as an auditor without enrollment', async () => {
    const api = createAuthApi(createFakeAuthClient(users.map((u) => ({ ...u }))).client);
    expect(await api.signIn('auditor@x.io', 'right-password-6')).toEqual({ kind: 'signed-in', role: 'auditor' });
  });
  it('never treats an account that is both admin and auditor as an auditor, nor exempts it', async () => {
    const api = createAuthApi(createFakeAuthClient(users.map((u) => ({ ...u }))).client);
    expect(await api.signIn('admin-auditor@x.io', 'right-password-7')).toEqual({ kind: 'needs-enrollment' });
  });
  it('never exempts an admin from MFA enrollment', async () => {
    const api = createAuthApi(createFakeAuthClient(users.map((u) => ({ ...u }))).client);
    expect(await api.signIn('exempt-admin@x.io', 'right-password-5')).toEqual({ kind: 'needs-enrollment' });
  });
  it('asks for a TOTP code, then signs in with the admin role', async () => {
    const api = createAuthApi(createFakeAuthClient(users.map((u) => ({ ...u }))).client);
    expect(await api.signIn('mfa@x.io', 'right-password-1')).toEqual({ kind: 'needs-totp' });
    expect(await api.verifyTotp('123456')).toEqual({ kind: 'signed-in', role: 'admin' });
  });

  it('rejects a wrong TOTP code and a wrong backup code without echoing them', async () => {
    const api = createAuthApi(createFakeAuthClient(users.map((u) => ({ ...u }))).client);
    await api.signIn('mfa@x.io', 'right-password-1');
    const t = await api.verifyTotp('999999');
    const b = await api.verifyBackupCode('NOPE-CODE');
    expect(t).toMatchObject({ kind: 'error', code: 'invalid-code' });
    expect(b).toMatchObject({ kind: 'error', code: 'invalid-backup-code' });
    expect(JSON.stringify([t, b])).not.toMatch(/999999|NOPE-CODE/);
    expect(await api.verifyBackupCode('BACKUP-1')).toEqual({ kind: 'signed-in', role: 'admin' });
  });

  it('forces enrollment for a user without two-factor, then lets them in after the first code', async () => {
    const api = createAuthApi(createFakeAuthClient(users.map((u) => ({ ...u }))).client);
    expect(await api.signIn('plain@x.io', 'right-password-2')).toEqual({ kind: 'needs-enrollment' });
    expect(await api.enrollStart('wrong')).toMatchObject({ kind: 'error' });
    const start = await api.enrollStart('right-password-2');
    expect(start).toMatchObject({ kind: 'ok' });
    if (start.kind === 'ok') expect(start.backupCodes).toHaveLength(10);
    expect(await api.enrollVerify('000000')).toMatchObject({ kind: 'error', code: 'invalid-code' });
    expect(await api.enrollVerify('123456')).toEqual({ kind: 'signed-in', role: 'viewer' });
  });

  it('reports a wrong password generically and a locked account with the wait time', async () => {
    const api = createAuthApi(createFakeAuthClient(users.map((u) => ({ ...u }))).client);
    const wrong = await api.signIn('plain@x.io', 'hunter2-password');
    expect(wrong).toMatchObject({ kind: 'error', code: 'invalid-credentials', message: 'Invalid email or password.' });
    expect(JSON.stringify(wrong)).not.toContain('hunter2');
    const locked = await api.signIn('locked@x.io', 'right-password-3');
    expect(locked).toMatchObject({ kind: 'error', code: 'locked' });
    expect(locked.kind === 'error' && locked.message).toContain('5 minute');
  });

  it('keeps the app closed when a restored session has no confirmed second factor', async () => {
    const fresh = createAuthApi(createFakeAuthClient([]).client);
    expect(await fresh.session()).toEqual({ kind: 'signed-out' });
    const noMfa = createAuthApi(createFakeAuthClient([], { restoredSession: { twoFactorEnabled: false } }).client);
    expect(await noMfa.session()).toEqual({ kind: 'needs-enrollment' });
    const withMfa = createAuthApi(createFakeAuthClient([], { restoredSession: { twoFactorEnabled: true } }).client);
    expect(await withMfa.session()).toEqual({ kind: 'signed-in', role: 'viewer' });
  });
});

describe('describeError', () => {
  it('maps the Better Auth codes to English messages', () => {
    expect(describeError({ code: 'TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE' }).code).toBe('too-many-attempts');
    expect(describeError({ code: 'INVALID_TWO_FACTOR_COOKIE' }).code).toBe('challenge-expired');
    expect(describeError({ code: 'SOMETHING_ELSE', status: 500 }).code).toBe('unknown');
  });
});
