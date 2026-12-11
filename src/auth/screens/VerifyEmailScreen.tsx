import { useEffect, useState } from 'react';
import { useAuth } from '../AuthProvider';
import { SIGN_UP_DOMAIN } from '../authClient';
import { BrandMark } from '../../ui/BrandMark';

const RESEND_WAIT_S = 60;

/**
 * Signed in, but the database does not let this account read yet: an @amazon.com address waiting for its emailed
 * link, or an address at another domain, which cannot get access by itself.
 */
export function VerifyEmailScreen() {
  const { api, apply, verification, signOut } = useAuth();
  const email = verification?.email ?? '';
  const amazon = verification?.amazon === true;
  const [wait, setWait] = useState(amazon ? RESEND_WAIT_S : 0);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (wait <= 0) return;
    const t = window.setTimeout(() => setWait((w) => w - 1), 1000);
    return () => window.clearTimeout(t);
  }, [wait]);

  async function resend() {
    setNotice(null);
    setBusy(true);
    const r = await api.resendVerification(email);
    setBusy(false);
    setWait(RESEND_WAIT_S);
    setNotice(r.ok ? { ok: true, text: `We sent a new link to ${email}.` } : { ok: false, text: r.message ?? 'Could not send the email. Try again.' });
  }
  async function recheck() {
    setNotice(null);
    setBusy(true);
    const s = await api.session();
    setBusy(false);
    if (s.kind === 'signed-in') apply({ kind: 'signed-in', role: s.role });
    // Verified: next comes the required authenticator setup.
    else if (s.kind === 'needs-enrollment') apply({ kind: 'needs-enrollment' });
    else setNotice({ ok: false, text: 'Your email is not confirmed yet. Open the link in the email, or sign in again after opening it.' });
  }

  return (
    <main className="auth-screen">
      <section className="auth-card verify-card" aria-labelledby="verify-title">
        <div className="brand"><BrandMark /><span>FindingTrail</span></div>
        <span className="verify-icon" aria-hidden="true">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="m4 7 8 6 8-6" /></svg>
        </span>
        {amazon ? (
          <>
            <h1 id="verify-title">Check your inbox</h1>
            <p className="auth-hint">
              We sent a confirmation link to <strong>{email}</strong>. Open it to confirm your address: it signs you in, and then you
              set up an authenticator app, which every account needs. The link may take a minute to arrive; check the spam folder too.
            </p>
            {notice ? <p role={notice.ok ? 'status' : 'alert'} className={notice.ok ? 'auth-notice' : 'auth-error'}>{notice.text}</p> : null}
            <button type="button" className="btn-primary" onClick={() => void recheck()} disabled={busy}>I confirmed my email</button>
            <button type="button" onClick={() => void resend()} disabled={busy || wait > 0}>
              {wait > 0 ? `Send the link again in ${wait}s` : 'Send the link again'}
            </button>
          </>
        ) : (
          <>
            <h1 id="verify-title">Access is limited</h1>
            <p className="auth-hint">
              <strong>{email || 'This account'}</strong> cannot see data in this workspace. Self sign-up is open to {SIGN_UP_DOMAIN} addresses;
              other accounts need an invitation from an admin.
            </p>
          </>
        )}
        <button type="button" className="auth-link-btn" onClick={signOut}>Use another account</button>
      </section>
    </main>
  );
}
