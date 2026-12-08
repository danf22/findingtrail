import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '../AuthProvider';
import { BrandMark } from '../../ui/BrandMark';
import type { Role } from '../authClient';

const QrCode = lazy(() => import('../QrCode'));

type Step = { name: 'password' } | { name: 'verify'; uri: string; codes: string[] } | { name: 'codes'; codes: string[]; role: Role };

/** Forced enrollment: password -> QR + verify first code -> show backup codes once. The app stays closed until done. */
export function MfaEnrollmentScreen() {
  const { api, apply, signOut } = useAuth();
  const [step, setStep] = useState<Step>({ name: 'password' });
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.focus(), [step.name]);

  async function start(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await api.enrollStart(password);
    setBusy(false);
    setPassword('');
    if (r.kind === 'error') setError(r.message);
    else setStep({ name: 'verify', uri: r.totpUri, codes: r.backupCodes });
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    if (step.name !== 'verify') return;
    setBusy(true);
    setError(null);
    const r = await api.enrollVerify(code);
    setBusy(false);
    if (r.kind === 'error') {
      setError(r.message);
      setCode('');
    } else if (r.kind === 'signed-in') setStep({ name: 'codes', codes: step.codes, role: r.role });
  }

  if (step.name === 'password') {
    return (
      <main className="auth-screen">
        <form className="auth-card" onSubmit={start} aria-labelledby="enroll-title">
          <div className="brand"><BrandMark /><span>Aikido PR Insights</span></div>
          <h1 id="enroll-title">Set up two-step verification</h1>
          <p className="auth-hint">Two-step verification is required for this app. Confirm your password to begin.</p>
          <label htmlFor="enroll-password">Current password</label>
          <input id="enroll-password" ref={inputRef} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          <div role="alert" className="auth-error">{error}</div>
          <button type="submit" disabled={busy}>{busy ? 'Working…' : 'Continue'}</button>
          <button type="button" className="link-button" onClick={signOut}>Sign out</button>
        </form>
      </main>
    );
  }

  if (step.name === 'verify') {
    return (
      <main className="auth-screen">
        <form className="auth-card" onSubmit={verify} aria-labelledby="enroll-title">
          <div className="brand"><BrandMark /><span>Aikido PR Insights</span></div>
          <h1 id="enroll-title">Scan the QR code</h1>
          <p className="auth-hint">Scan it with an authenticator app, then enter the 6-digit code it shows.</p>
          <Suspense fallback={<p role="status">Loading…</p>}>
            <QrCode uri={step.uri} />
          </Suspense>
          <label htmlFor="enroll-code">Authentication code</label>
          <input id="enroll-code" className="code-input" ref={inputRef} type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value)} />
          <div role="alert" className="auth-error">{error}</div>
          <button type="submit" disabled={busy}>{busy ? 'Verifying…' : 'Verify and enable'}</button>
          <button type="button" className="link-button" onClick={signOut}>Sign out</button>
        </form>
      </main>
    );
  }

  const { codes, role } = step;
  return (
    <main className="auth-screen">
      <section className="auth-card" aria-labelledby="codes-title">
        <div className="brand"><BrandMark /><span>Aikido PR Insights</span></div>
        <h1 id="codes-title">Save your backup codes</h1>
        <p className="auth-hint">Each code works once if you lose access to your authenticator app. They are shown only now.</p>
        <ul className="backup-codes" aria-label="Backup codes">
          {codes.map((c) => <li key={c}><code>{c}</code></li>)}
        </ul>
        <button
          type="button"
          onClick={() => navigator.clipboard?.writeText(codes.join('\n')).then(() => setCopied(true), () => setCopied(false))}
        >
          Copy codes
        </button>
        {copied ? <p role="status" className="status-ok">Copied.</p> : null}
        <button type="button" className="btn-primary" onClick={() => apply({ kind: 'signed-in', role })}>I saved them</button>
      </section>
    </main>
  );
}
