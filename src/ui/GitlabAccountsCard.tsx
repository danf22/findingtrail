import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  checkGitlabScannerAccounts,
  DEFAULT_TOOLS,
  GITLAB_USERNAME,
  MAX_GITLAB_SCANNER_ACCOUNTS,
  MAX_GITLAB_USERNAME_LENGTH,
  type GitlabScannerAccount,
} from '@findingtrail/domain';
import { useDataSource } from '../data/DataProvider';
import type { AdminApi } from '../data/types';
import { ErrorState, Loading } from './states';
import { toolLabel } from './labels';
import { useAsync } from './useAsync';

const TITLE = 'GitLab scanner accounts';
const HINT = 'Use this for scanners that comment as a normal GitLab user, such as Snyk. Only exact usernames are accepted.';

/** Why a username cannot be added, as text for the field; null when it can. */
function usernameError(raw: string, list: GitlabScannerAccount[]): string | null {
  const name = raw.trim();
  if (!name) return 'Enter a GitLab username.';
  if (name.length > MAX_GITLAB_USERNAME_LENGTH || !GITLAB_USERNAME.test(name)) return 'Use the exact GitLab username: letters, digits, underscore, dot or hyphen, with no spaces or @.';
  if (list.some((a) => a.username.toLowerCase() === name.toLowerCase())) return 'This username is already listed.';
  if (list.length >= MAX_GITLAB_SCANNER_ACCOUNTS) return `At most ${MAX_GITLAB_SCANNER_ACCOUNTS} accounts can be listed.`;
  return null;
}

/**
 * GitLab users whose comments are read as a scanner's although GitLab does not flag them as bots (the Snyk integration
 * comments as the user `snyk`). Exact usernames only, so a look-alike account never counts. Saving a changed list makes
 * the next sync re-read the GitLab projects.
 */
export function GitlabAccountsCard({ api, readOnly }: { api: AdminApi; readOnly: boolean }) {
  const demo = useDataSource().mode === 'demo';
  const [version, setVersion] = useState(0);
  const loaded = useAsync(() => api.getAdminSettings(), `gitlab-accounts:${version}`);
  const [list, setList] = useState<GitlabScannerAccount[]>([]);
  const [dirty, setDirty] = useState(false);
  const [username, setUsername] = useState('');
  const [tool, setTool] = useState('snyk');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    if (loaded.state.status === 'ready') {
      setList(loaded.state.data.gitlabAccounts ?? []);
      setDirty(false);
    }
  }, [loaded.state]);
  if (loaded.state.status === 'loading') return <Section><Loading label="Loading the GitLab scanner accounts" rows={1} /></Section>;
  if (loaded.state.status === 'error') return <Section><ErrorState message="Could not load the GitLab scanner accounts." retry={loaded.retry} /></Section>;
  const locked = readOnly || demo;
  const add = (e: FormEvent) => {
    e.preventDefault();
    const err = usernameError(username, list);
    setFieldError(err);
    if (err) return;
    setList([...list, { username: username.trim(), tool }]);
    setDirty(true);
    setUsername('');
    setNotice(null);
  };
  const remove = (name: string) => {
    setList(list.filter((a) => a.username !== name));
    setDirty(true);
    setNotice(null);
  };
  async function save() {
    setNotice(null);
    if (!checkGitlabScannerAccounts(list).ok) {
      setNotice({ ok: false, text: 'The list is not valid. Check the usernames and try again.' });
      return;
    }
    setBusy(true);
    try {
      await api.setGitlabScannerAccounts(list);
      setNotice({ ok: true, text: 'Saved. The next sync reads the GitLab projects again with this list.' });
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
      {demo ? <p className="panel-note">Demo mode: the list cannot be changed because the demo has no GitLab connection.</p> : null}
      {list.length === 0 ? (
        <p className="panel-note">No accounts listed. Only users that GitLab flags as bots are read as scanners.</p>
      ) : (
        <ul aria-label="Listed GitLab scanner accounts" className="admin-list">
          {list.map((a) => (
            <li key={a.username}>
              <code>{a.username}</code> reads as {toolLabel(a.tool)}{' '}
              {locked ? null : <button type="button" onClick={() => remove(a.username)} aria-label={`Remove ${a.username}`}>Remove</button>}
            </li>
          ))}
        </ul>
      )}
      {locked ? null : (
        <>
          <form className="gitlab-form" onSubmit={add} aria-label="Add a GitLab scanner account">
            <div className="admin-field">
              <label htmlFor="gitlab-account-username">GitLab username</label>
              <input
                id="gitlab-account-username"
                type="text"
                autoComplete="off"
                spellCheck={false}
                maxLength={MAX_GITLAB_USERNAME_LENGTH}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                aria-invalid={fieldError !== null}
                aria-describedby={fieldError ? 'gitlab-account-error' : undefined}
              />
              {fieldError ? <p id="gitlab-account-error" role="alert" className="status-error">{fieldError}</p> : null}
            </div>
            <div className="admin-field">
              <label htmlFor="gitlab-account-tool">Reads as</label>
              <select id="gitlab-account-tool" value={tool} onChange={(e) => setTool(e.target.value)}>
                {DEFAULT_TOOLS.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </div>
            <button type="submit">Add account</button>
          </form>
          <p>
            <button type="button" className="btn-primary" onClick={() => void save()} disabled={!dirty || busy}>{busy ? 'Saving…' : 'Save accounts'}</button>
          </p>
          <p className="panel-note">Saving a changed list makes the next GitLab sync read every GitLab project from the start of its history, so earlier comments of these accounts are picked up.</p>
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
