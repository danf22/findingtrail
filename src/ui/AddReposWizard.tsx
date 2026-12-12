import { useState, type FormEvent } from 'react';
import type { AdminApi, RepoSetting } from '../data/types';
import { insightsHref } from './router';

type Source = 'installation' | 'public' | 'gitlab';
type Step = 'source' | 'pick' | 'import' | 'done';
interface LineResult {
  input: string;
  ok: boolean;
  text: string;
}
/** Classify runs are capped per call; this many calls clear a few hundred new replies. */
export const MAX_CLASSIFY_PASSES = 5;
const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');
const repoCount = (n: number) => `${n} ${n === 1 ? 'repository' : 'repositories'}`;
/** Repositories of the installation the admin can still add: accessible and not tracked yet. */
export const addableRepos = (repos: RepoSetting[], source: 'github' | 'gitlab' = 'github') =>
  repos
    .filter((r) => r.source === source && !r.external && !r.included && r.accessState === 'ok')
    .sort((a, b) => a.fullName.localeCompare(b.fullName));
/** One entry per non-empty line or comma-separated item, duplicates removed. */
export const parseRepoList = (text: string) => [...new Set(text.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean))];

/**
 * Guided flow to track more repositories: choose where they come from, pick them, then import their history.
 * Only the repositories added in this flow are imported, so tracked ones are not read again.
 */
export function AddReposWizard({
  api,
  repos,
  onChanged,
  onClose,
  gitlab = false,
}: {
  api: AdminApi;
  repos: RepoSetting[];
  onChanged: () => void;
  onClose: () => void;
  /** GitLab is connected: offer its projects as a third source. */
  gitlab?: boolean;
}) {
  const [step, setStep] = useState<Step>('source');
  const [source, setSource] = useState<Source>('installation');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [publicText, setPublicText] = useState('');
  const [lines, setLines] = useState<LineResult[]>([]);
  const [added, setAdded] = useState<string[]>([]);
  const [remaining, setRemaining] = useState<string[]>([]);
  const [progress, setProgress] = useState<string | null>(null);
  const [analyzed, setAnalyzed] = useState<string | null>(null);

  const candidates = addableRepos(repos, source === 'gitlab' ? 'gitlab' : 'github').filter((r) => r.fullName.toLowerCase().includes(filter.trim().toLowerCase()));
  const stepNo = { source: 1, pick: 2, import: 3, done: 3 }[step];

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const refresh = () =>
    run(async () => {
      const r = source === 'gitlab' ? await api.syncGitlabProjects() : await api.syncRepos();
      setNote(`Repository list updated: ${r.accessible} accessible, ${r.added} new.`);
      onChanged();
    });
  const includePicked = () =>
    run(async () => {
      const names = [...picked];
      for (const n of names) await api.setRepoIncluded(n, true);
      setAdded(names);
      setStep('import');
      onChanged();
    });
  const addPublic = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const results: LineResult[] = [];
      const names: string[] = [];
      for (const input of parseRepoList(publicText)) {
        try {
          const name = source === 'gitlab' ? await api.addGitlabProject(input) : await api.addPublicRepo(input);
          names.push(name);
          results.push({ input, ok: true, text: `Added ${name}` });
        } catch (err) {
          results.push({ input, ok: false, text: message(err) });
        }
      }
      setLines(results);
      if (names.length) {
        setAdded(names);
        setPublicText(results.filter((r) => !r.ok).map((r) => r.input).join('\n'));
        onChanged();
      }
    });
  };
  const importHistory = () =>
    run(async () => {
      const r = await api.startBackfill(remaining.length ? remaining : added);
      onChanged();
      if (r.status === 'partial') setRemaining(r.remaining.filter((n) => added.includes(n)));
      else {
        setRemaining([]);
        setStep('done');
      }
    });
  /** Classifies the new replies (several capped passes if needed), then generates a fresh analysis. */
  const analyze = () =>
    run(async () => {
      setAnalyzed(null);
      let classified = 0;
      let left = 0;
      try {
        for (let pass = 1; pass <= MAX_CLASSIFY_PASSES; pass++) {
          setProgress(`Classifying replies${pass > 1 ? ` (pass ${pass})` : ''}…`);
          const r = await api.classifyReplies();
          classified += r.classified;
          left = r.remaining;
          if (r.status !== 'partial' || r.remaining === 0 || r.classified === 0) break;
        }
        setProgress('Generating the analysis…');
        await api.generateInsights({});
      } finally {
        setProgress(null);
        onChanged();
      }
      setAnalyzed(
        `Classified ${classified} ${classified === 1 ? 'reply' : 'replies'} and generated a new analysis.${left ? ` ${left} replies are still waiting; press Classify and analyze again.` : ''}`,
      );
    });
  const restart = () => {
    setStep('source');
    setPicked(new Set());
    setLines([]);
    setAdded([]);
    setRemaining([]);
    setNote(null);
    setError(null);
    setAnalyzed(null);
  };

  return (
    <section className="panel admin-section wizard" aria-label="Add repositories">
      <div className="wizard-head">
        <h3>Add repositories</h3>
        <button type="button" className="btn-link" onClick={onClose}>Close</button>
      </div>
      <p className="panel-note">Step {stepNo} of 3</p>

      {step === 'source' ? (
        <fieldset className="wizard-choices">
          <legend>Where is the repository?</legend>
          <label className={`wizard-choice${source === 'installation' ? ' is-selected' : ''}`}>
            <input type="radio" name="repo-source" checked={source === 'installation'} onChange={() => setSource('installation')} />
            <span>
              <strong>In my GitHub installation</strong>
              <span className="panel-note">Repositories you or your organization gave the FindingTrail App access to. Updates arrive live through webhooks.</span>
            </span>
          </label>
          <label className={`wizard-choice${source === 'public' ? ' is-selected' : ''}`}>
            <input type="radio" name="repo-source" checked={source === 'public'} onChange={() => setSource('public')} />
            <span>
              <strong>Any public repository</strong>
              <span className="panel-note">Any public repository on GitHub, even from other owners. Read-only, refreshed every 6 hours.</span>
            </span>
          </label>
          {gitlab ? (
            <label className={`wizard-choice${source === 'gitlab' ? ' is-selected' : ''}`}>
              <input type="radio" name="repo-source" checked={source === 'gitlab'} onChange={() => setSource('gitlab')} />
              <span>
                <strong>A GitLab project</strong>
                <span className="panel-note">Projects your GitLab token can read: pick from the list or paste a project URL. Refreshed every 6 hours.</span>
              </span>
            </label>
          ) : null}
          <div className="setup-actions">
            <button type="button" className="btn-primary" onClick={() => setStep('pick')}>Next</button>
          </div>
        </fieldset>
      ) : null}

      {step === 'pick' && (source === 'installation' || source === 'gitlab') ? (
        <div className="wizard-body">
          <p>
            {source === 'gitlab'
              ? 'Pick the GitLab projects to track. Missing one? Paste its URL below, or give the token access to it on GitLab and refresh the list.'
              : 'Pick the repositories to track. Missing one? Give the App access to it on GitHub, then refresh the list.'}
          </p>
          <div className="setup-actions">
            <input type="search" aria-label="Filter repositories" placeholder="Filter by name" value={filter} onChange={(e) => setFilter(e.target.value)} />
            <button type="button" onClick={() => void refresh()} disabled={busy}>Refresh list</button>
          </div>
          {candidates.length === 0 ? (
            <p className="panel-note">{filter ? 'No repository matches the filter.' : source === 'gitlab' ? 'No untracked GitLab project in the list. Press Refresh list to load them.' : 'Every repository of the installation is already tracked.'}</p>
          ) : (
            <ul className="wizard-list" aria-label="Repositories to add">
              {candidates.map((r) => (
                <li key={r.fullName}>
                  <label>
                    <input
                      type="checkbox"
                      checked={picked.has(r.fullName)}
                      onChange={(e) =>
                        setPicked((p) => {
                          const next = new Set(p);
                          if (e.target.checked) next.add(r.fullName);
                          else next.delete(r.fullName);
                          return next;
                        })
                      }
                    />
                    {r.fullName}
                    {r.archived ? <span className="pill pill-muted">Archived</span> : null}
                  </label>
                </li>
              ))}
            </ul>
          )}
          <div className="setup-actions">
            <button type="button" onClick={() => setStep('source')}>Back</button>
            <button type="button" className="btn-primary" onClick={() => void includePicked()} disabled={busy || picked.size === 0}>
              {busy ? 'Adding…' : picked.size ? `Add ${repoCount(picked.size)}` : 'Add'}
            </button>
          </div>
        </div>
      ) : null}

      {step === 'pick' && (source === 'public' || source === 'gitlab') ? (
        <form className="wizard-body" onSubmit={addPublic}>
          <label htmlFor="wizard-public">{source === 'gitlab' ? 'GitLab projects by path or URL, one per line' : 'Public repositories, one per line'}</label>
          <textarea
            id="wizard-public"
            rows={4}
            placeholder={source === 'gitlab' ? 'group/project\nhttps://gitlab.com/group/sub/project' : 'owner/repo\nhttps://github.com/owner/repo'}
            value={publicText}
            onChange={(e) => setPublicText(e.target.value)}
          />
          <p className="panel-note">{source === 'gitlab' ? 'Use the project path shown on GitLab, or paste the project URL.' : 'Use the name shown on GitHub (owner/repo) or paste the repository URL.'}</p>
          {lines.length ? (
            <ul className="wizard-results" aria-label="Results">
              {lines.map((l) => (
                <li key={l.input} className={l.ok ? 'status-ok' : 'status-error'}>{l.ok ? '✓' : '✗'} {l.input}: {l.text}</li>
              ))}
            </ul>
          ) : null}
          <div className="setup-actions">
            {source === 'public' ? <button type="button" onClick={() => setStep('source')}>Back</button> : null}
            <button type="submit" className="btn-primary" disabled={busy || parseRepoList(publicText).length === 0}>{busy ? 'Adding…' : source === 'gitlab' ? 'Add by URL' : 'Add'}</button>
            {added.length ? <button type="button" onClick={() => setStep('import')}>Next: import {repoCount(added.length)}</button> : null}
          </div>
        </form>
      ) : null}

      {step === 'import' ? (
        <div className="wizard-body">
          <p>Import the past pull request comments of {added.join(', ')}.</p>
          {remaining.length ? <p className="panel-note">Paused with {repoCount(remaining.length)} left. Large repositories take several runs; press Import again to continue.</p> : null}
          <div className="setup-actions">
            <button type="button" className="btn-primary" onClick={() => void importHistory()} disabled={busy}>{busy ? 'Importing…' : remaining.length ? 'Continue import' : 'Import history'}</button>
            <button type="button" className="btn-link" onClick={onClose}>Later</button>
          </div>
        </div>
      ) : null}

      {step === 'done' ? (
        <div className="wizard-body">
          <p role="status" className="status-ok">Imported {repoCount(added.length)}: {added.join(', ')}.</p>
          <p className="panel-note">To include them in the AI report, classify the new developer replies and generate a new analysis. This calls the AI model and takes a minute or two.</p>
          {progress ? <p role="status" aria-live="polite">{progress}</p> : null}
          {analyzed ? <p role="status" className="status-ok">{analyzed}</p> : null}
          <div className="setup-actions">
            <button type="button" className="btn-primary" onClick={() => void analyze()} disabled={busy}>{busy ? 'Working…' : 'Classify and analyze'}</button>
            <button type="button" onClick={restart} disabled={busy}>Add more</button>
            <a href={insightsHref()} className="btn-link">Open Insights</a>
            <button type="button" className="btn-link" onClick={onClose}>Close</button>
          </div>
        </div>
      ) : null}

      {note && step === 'pick' ? <p role="status" className="status-ok">{note}</p> : null}
      {error ? <p role="alert" className="status-error">{error}</p> : null}
    </section>
  );
}
