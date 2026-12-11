import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '../AuthProvider';
import { BrandMark } from '../../ui/BrandMark';

export function SignInScreen({ onBack, onSignUp }: { onBack?: () => void; onSignUp?: () => void } = {}) {
  const { api, apply, notice } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  useEffect(() => emailRef.current?.focus(), []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const result = await api.signIn(email.trim(), password);
    setBusy(false);
    if (result.kind === 'error') setError(result.message);
    else apply(result);
  }

  return (
    <main className="auth-screen">
      <form className="auth-card" onSubmit={submit} aria-labelledby="signin-title">
        {onBack ? (
          <a className="auth-back" href="#/" onClick={(e) => { e.preventDefault(); onBack(); }}>← Back to the product page</a>
        ) : null}
        <div className="brand"><BrandMark /><span>FindingTrail</span></div>
        <h1 id="signin-title">Sign in</h1>
        <p className="auth-hint">Sign in to track the security findings that scanners post on your pull requests and how developers answer them.</p>
        {notice ? <p role="status" className="auth-notice">{notice}</p> : null}
        <label htmlFor="signin-email">Email</label>
        <input id="signin-email" ref={emailRef} type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <label htmlFor="signin-password">Password</label>
        <input id="signin-password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        <div role="alert" className="auth-error">{error}</div>
        <button type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        {onSignUp ? (
          <p className="auth-switch">
            Amplify Your Ideas judge?{' '}
            <a href="#/signup" onClick={(e) => { e.preventDefault(); onSignUp(); }}>Create an account with your @amazon.com email</a>
          </p>
        ) : null}
      </form>
    </main>
  );
}
