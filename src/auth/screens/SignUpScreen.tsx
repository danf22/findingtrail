import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '../AuthProvider';
import { isSignUpEmail, MIN_PASSWORD_LENGTH, SIGN_UP_DOMAIN } from '../authClient';
import { BrandMark } from '../../ui/BrandMark';

export const SIGN_UP_HASH = '#/signup';

/** Self sign-up for the hackathon judges. The database only lets verified @amazon.com addresses read. */
export function SignUpScreen({ onSignIn, onBack }: { onSignIn: () => void; onBack?: () => void }) {
  const { api, apply } = useAuth();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => nameRef.current?.focus(), []);
  const emailOk = email.trim() === '' || isSignUpEmail(email);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!isSignUpEmail(email)) return setError(`Use your ${SIGN_UP_DOMAIN} email address.`);
    if (password.length < MIN_PASSWORD_LENGTH) return setError(`Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`);
    if (password !== confirm) return setError('The passwords do not match.');
    setBusy(true);
    const result = await api.signUp(name, email, password);
    setBusy(false);
    if (result.kind === 'error') setError(result.message);
    else apply(result);
  }

  return (
    <main className="auth-screen">
      <form className="auth-card" onSubmit={submit} aria-labelledby="signup-title" noValidate>
        {onBack ? (
          <a className="auth-back" href="#/" onClick={(e) => { e.preventDefault(); onBack(); }}>← Back to the product page</a>
        ) : null}
        <div className="brand"><BrandMark /><span>FindingTrail</span></div>
        <h1 id="signup-title">Create your account</h1>
        <p className="auth-hint">
          For the hackathon judges. Use your <strong>{SIGN_UP_DOMAIN}</strong> email: we send a link to confirm it before you can see any data.
        </p>
        <label htmlFor="signup-name">Name</label>
        <input id="signup-name" ref={nameRef} autoComplete="name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        <label htmlFor="signup-email">Work email</label>
        <input
          id="signup-email"
          type="email"
          autoComplete="username"
          inputMode="email"
          placeholder={`you${SIGN_UP_DOMAIN}`}
          required
          aria-invalid={!emailOk}
          aria-describedby="signup-email-hint"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <p id="signup-email-hint" className={`auth-field-hint${emailOk ? '' : ' is-error'}`}>
          {emailOk ? `Only ${SIGN_UP_DOMAIN} addresses can sign up.` : `This address is not an ${SIGN_UP_DOMAIN} address.`}
        </p>
        <label htmlFor="signup-password">Password</label>
        <input
          id="signup-password"
          type="password"
          autoComplete="new-password"
          required
          minLength={MIN_PASSWORD_LENGTH}
          aria-describedby="signup-password-hint"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <p id="signup-password-hint" className="auth-field-hint">At least {MIN_PASSWORD_LENGTH} characters.</p>
        <label htmlFor="signup-confirm">Confirm password</label>
        <input id="signup-confirm" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        <div role="alert" className="auth-error">{error}</div>
        <button type="submit" disabled={busy}>{busy ? 'Creating account…' : 'Create account'}</button>
        <p className="auth-switch">
          Already have an account?{' '}
          <a href="#/signin" onClick={(e) => { e.preventDefault(); onSignIn(); }}>Sign in</a>
        </p>
      </form>
    </main>
  );
}
