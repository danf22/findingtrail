import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '../AuthProvider';
import { BrandMark } from '../../ui/BrandMark';

export function MfaChallengeScreen() {
  const { api, apply, signOut } = useAuth();
  const [backup, setBackup] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.focus(), [backup]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const result = await (backup ? api.verifyBackupCode(code) : api.verifyTotp(code));
    setBusy(false);
    if (result.kind === 'error') {
      setError(result.message);
      setCode('');
    } else apply(result);
  }

  return (
    <main className="auth-screen">
      <form className="auth-card" onSubmit={submit} aria-labelledby="mfa-title">
        <div className="brand"><BrandMark /><span>Aikido PR Insights</span></div>
        <h1 id="mfa-title">Two-step verification</h1>
        <p className="auth-hint">
          {backup ? 'Enter one of your backup codes.' : 'Enter the 6-digit code from your authenticator app.'}
        </p>
        <label htmlFor="mfa-code">{backup ? 'Backup code' : 'Authentication code'}</label>
        <input
          id="mfa-code"
          className="code-input"
          ref={inputRef}
          key={backup ? 'backup' : 'totp'}
          type="text"
          inputMode={backup ? 'text' : 'numeric'}
          autoComplete="one-time-code"
          pattern={backup ? undefined : '[0-9]{6}'}
          maxLength={backup ? 32 : 6}
          required
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        <div role="alert" className="auth-error">{error}</div>
        <button type="submit" disabled={busy}>{busy ? 'Verifying…' : 'Verify'}</button>
        <button type="button" className="link-button" onClick={() => { setBackup(!backup); setCode(''); setError(null); }}>
          {backup ? 'Use an authenticator code instead' : 'Use a backup code'}
        </button>
        <button type="button" className="link-button" onClick={signOut}>Cancel</button>
      </form>
    </main>
  );
}
