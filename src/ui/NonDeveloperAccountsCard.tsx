import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { checkNonDeveloperAccounts, GITLAB_USERNAME, MAX_GITLAB_USERNAME_LENGTH, MAX_NON_DEVELOPER_ACCOUNTS } from '@findingtrail/domain';
import { useDataSource } from '../data/DataProvider';
import type { AdminApi } from '../data/types';
import { ErrorState, Loading } from './states';
import { useAsync } from './useAsync';
const TITLE = 'Accounts that are not developers';
const HINT = 'Machine users such as CI helpers or release bots. Their comments are never counted as developer replies. Use exact GitHub logins or GitLab usernames. A scanner account keeps reading as a scanner.';
/** Why a username cannot be added, as text for the field; null when it can. */
function usernameError(raw: string, list: string[]): string | null {
  const name = raw.trim();
  if (!name) return 'Enter a username.';
  if (name.length > MAX_GITLAB_USERNAME_LENGTH || !GITLAB_USERNAME.test(name)) return 'Use the exact username: letters, digits, underscore, dot or hyphen, with no spaces or @.';
  if (list.some((a) => a.toLowerCase() === name.toLowerCase())) return 'This username is already listed.';
  if (list.length >= MAX_NON_DEVELOPER_ACCOUNTS) return `At most ${MAX_NON_DEVELOPER_ACCOUNTS} accounts can be listed.`;
  return null;
}
/**
 * Users (GitHub logins or GitLab usernames) that are machine users, not developers. Exact usernames only, so a
 * look-alike account never counts. Saving a changed list makes the next sync re-read the GitLab projects.
 */
export function NonDeveloperAccountsCard({ api, readOnly }: { api: AdminApi; readOnly: boolean }) {
  const demo = useDataSource().mode === 'demo';
  const [version, setVersion] = useState(0);
  const loaded = useAsync(() => api.getAdminSettings(), `non-developer-accounts:${version}`);
  const [list, setList] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);
  const [username, setUsername] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    if (loaded.state.status === 'ready') {
      setList(loaded.state.data.nonDevelopers ?? []);
      setDirty(false);
    }
  }, [loaded.state]);
  if (loaded.state.status === 'loading') return <Section><Loading label="Loading the accounts that are not developers" rows={1} /></Section>;
  if (loaded.state.status === 'error') return <Section><ErrorState message="Could not load the accounts that are not developers." retry={loaded.retry} /></Section>;
  const locked = readOnly || demo;
  const add = (e: FormEvent) => {
    e.preventDefault();
    const err = usernameError(username, list);
    setFieldError(err);
    if (err) return;
    setList([...list, username.trim()]);
    setDirty(true);
    setUsername('');
    setNotice(null);
  };
  const remove = (name: string) => {
    setList(list.filter((a) => a !== name));
    setDirty(true);
    setNotice(null);
  };
  async function save() {
    setNotice(null);
    if (!checkNonDeveloperAccounts(list).ok) {
      setNotice({ ok: false, text: 'The list is not valid. Check the usernames and try again.' });
      return;
    }
    setBusy(true);
    try {
      await api.setNonDeveloperAccounts(list);
      setNotice({ ok: true, text: 'Saved. The next sync reads new comments with this list; GitLab projects are read again from the start.' });
      setVersion((v) => v + 1);
    } catch {
      // The upstream text is not shown: it can name columns or constraints.
      setNotice({ ok: false, text: 'Could not save the list. Try again.' });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Section>
      <p className="panel-note">{HINT}</p>
      {demo ? <p className="panel-note">Demo mode: the list cannot be changed in the demo.</p> : null}
      {list.length === 0 ? (
        <p className="panel-note">No accounts listed. Every author that is not a scanner or a bot counts as a developer.</p>
      ) : (
        <ul aria-label="Listed accounts that are not developers" className="admin-list">
          {list.map((a) => (
            <li key={a}>
              <code>{a}</code>{' '}
              {locked ? null : <button type="button" onClick={() => remove(a)} aria-label={`Remove ${a}`}>Remove</button>}
            </li>
          ))}
        </ul>
      )}
      {locked ? null : (
        <>
          <form className="gitlab-form" onSubmit={add} aria-label="Add an account that is not a developer">
            <div className="admin-field">
              <label htmlFor="non-developer-username">Username</label>
              <input
                id="non-developer-username"
                type="text"
                autoComplete="off"
                spellCheck={false}
                maxLength={MAX_GITLAB_USERNAME_LENGTH}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                aria-invalid={fieldError !== null}
                aria-describedby={fieldError ? 'non-developer-username-error' : undefined}
              />
              {fieldError ? <p id="non-developer-username-error" role="alert" className="status-error">{fieldError}</p> : null}
            </div>
            <button type="submit">Add account</button>
          </form>
          <p>
            <button type="button" className="btn-primary" onClick={() => void save()} disabled={!dirty || busy}>{busy ? 'Saving…' : 'Save accounts'}</button>
          </p>
        </>
      )}
      {notice ? <p role={notice.ok ? 'status' : 'alert'} className={notice.ok ? 'status-ok' : 'status-error'}>{notice.text}</p> : null}
    </Section>
  );
}
function Section({ children }: { children: ReactNode }) {
  return (
    <section className="panel admin-section" aria-label={TITLE}>
      <h3>{TITLE}</h3>
      {children}
    </section>
  );
}
