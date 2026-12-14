import type { KeyboardEvent } from 'react';
import type { Page } from '../data';
import { isResolvable, type ThreadFilters, type ThreadRow } from '@findingtrail/domain';
import { CheckCircleIcon, DashCircleIcon, ExternalIcon, FileIcon, NoReplyIcon, OpenCircleIcon, PrIcon, ReplyIcon } from './icons';
import { CLASSIFICATION_LABEL, formatDate, isGitlabRepo, PR_STATE_LABEL, providerName, relativeTime, safeUrl, SEVERITY_LABEL, typeLabel } from './labels';
import { ToolBadge } from './ToolBadge';
import { ResolutionPill } from './ResolutionPill';
import { threadHref } from './router';
import { EmptyState, ErrorState, Loading } from './states';
import type { AsyncState } from './useAsync';

export type ViewMode = 'cards' | 'table';

/** Arrow keys move focus between the thread links; Home/End jump to the first/last. Enter follows the focused link. */
function onListKeyDown(e: KeyboardEvent<HTMLElement>) {
  const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
  if (!keys.includes(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
  const links = [...e.currentTarget.querySelectorAll<HTMLAnchorElement>('a[data-nav]')];
  if (links.length === 0) return;
  const at = links.indexOf(document.activeElement as HTMLAnchorElement);
  let next = at;
  if (e.key === 'ArrowDown') next = Math.min(links.length - 1, at + 1);
  else if (e.key === 'ArrowUp') next = at <= 0 ? 0 : at - 1;
  else if (e.key === 'Home') next = 0;
  else next = links.length - 1;
  e.preventDefault();
  links[next]?.focus();
}

function RepoName({ repo }: { repo: string }) {
  const [owner, ...rest] = repo.split('/');
  return (
    <span className="repo" title={repo}>
      {rest.length ? <><span className="repo-owner">{owner}/</span><span className="repo-name">{rest.join('/')}</span></> : <span className="repo-name">{repo}</span>}
    </span>
  );
}

const prStatePill = (state: keyof typeof PR_STATE_LABEL) => <span className={`pr-state pr-${state}`}>{PR_STATE_LABEL[state]}</span>;

function StatusIcon({ thread }: { thread: ThreadRow['thread'] }) {
  const resolvable = isResolvable(thread);
  const label = !resolvable ? 'Not resolvable' : thread.resolved ? 'Resolved' : 'Open';
  const cls = !resolvable ? 'ind-muted' : thread.resolved ? 'ind-ok' : 'ind-open';
  const icon = !resolvable ? <DashCircleIcon /> : thread.resolved ? <CheckCircleIcon /> : <OpenCircleIcon />;
  return <span className={`ind ${cls}`} title={label}>{icon}<span className="sr-only">Status: {label}</span></span>;
}

function ReplyIndicator({ thread }: { thread: ThreadRow['thread'] }) {
  const has = !!thread.firstDevReplyAt;
  const label = has ? 'With reply' : 'No reply';
  return <span className={`ind ${has ? 'ind-ok' : 'ind-muted'}`} title={label}>{has ? <ReplyIcon /> : <NoReplyIcon />}<span className="sr-only">Dev reply: {label}</span></span>;
}

const filePath = (t: ThreadRow['thread']) => (t.path ? `${t.path}${t.line ? `:${t.line}` : ''}` : null);

function GithubLink({ row }: { row: ThreadRow }) {
  const url = safeUrl(row.pr?.url);
  if (!url) return null;
  return (
    <a className="gh-link" href={url} target="_blank" rel="noopener noreferrer" title={`Open on ${providerName(row.thread.repo)}`}>
      <ExternalIcon />
      <span className="sr-only">Open on {providerName(row.thread.repo)}: {row.thread.repo} {isGitlabRepo(row.thread.repo) ? 'MR' : 'PR'} {row.thread.prNumber}</span>
    </a>
  );
}

function ClassificationChip({ row }: { row: ThreadRow }) {
  const c = row.classification;
  if (!c) return null;
  return <span className={`reply-chip reply-${c.label}`} title="Reply type">{CLASSIFICATION_LABEL[c.label]}</span>;
}
function Card({ row, filters, index }: { row: ThreadRow; filters: ThreadFilters; index: number }) {
  const { thread: t, pr } = row;
  const path = filePath(t);
  return (
    <li className={`tcard sev-rail-${t.severity}`} style={{ ['--i' as string]: Math.min(index, 12) }}>
      <div className="tcard-top">
        <RepoName repo={t.repo} />
        <span className="tcard-pr">
          <PrIcon size={14} /> #{t.prNumber} {pr ? prStatePill(pr.state) : null}
        </span>
        <span className="tcard-actions"><GithubLink row={row} /></span>
      </div>
      <div className="tcard-mid">
        <span className={`sev sev-${t.severity}`}>{SEVERITY_LABEL[t.severity]}</span>
        <ToolBadge tool={t.tool} />
        <span className="type-chip">{typeLabel(t.findingType)}</span>
        <ClassificationChip row={row} />
      </div>
      <div className="tcard-bottom">
        <span className="path-line" title={path ?? undefined}>
          <FileIcon size={14} />
          <code>{path ?? '—'}</code>
        </span>
        <span className="tcard-inds"><StatusIcon thread={t} /><ReplyIndicator thread={t} /></span>
        <a
          data-nav
          className="tcard-link"
          href={threadHref(t.id, filters)}
          title={formatDate(t.createdAt)}
          aria-label={`Open thread ${t.repo} PR ${t.prNumber} from ${formatDate(t.createdAt)}`}
        >
          {relativeTime(t.createdAt) || formatDate(t.createdAt)}
        </a>
      </div>
    </li>
  );
}

function Table({ items, filters }: { items: ThreadRow[]; filters: ThreadFilters }) {
  return (
    <div className="table-wrap">
      <table className="threads">
        <thead>
          <tr>
            <th>Repository</th><th>Tool</th><th>PR</th><th>Type</th><th>Severity</th><th>Status</th><th>Reply</th><th>File</th><th>Date</th>
          </tr>
        </thead>
        <tbody>
          {items.map((row) => {
            const { thread: t, pr } = row;
            const path = filePath(t);
            return (
              <tr key={t.id} className={`sev-rail-${t.severity}`}>
                <td data-label="Repository" className="repo-pr"><RepoName repo={t.repo} /></td>
                <td data-label="Tool"><ToolBadge tool={t.tool} /></td>
                <td data-label="PR">#{t.prNumber} {pr ? prStatePill(pr.state) : null}</td>
                <td data-label="Type"><span className="type-chip">{typeLabel(t.findingType)}</span> <ClassificationChip row={row} /></td>
                <td data-label="Severity"><span className={`sev sev-${t.severity}`}>{SEVERITY_LABEL[t.severity]}</span></td>
                <td data-label="Status"><ResolutionPill thread={t} /></td>
                <td data-label="Reply">
                  <span className={`pill ${t.firstDevReplyAt ? 'pill-ok' : 'pill-muted'}`}>{t.firstDevReplyAt ? 'With reply' : 'No reply'}</span>
                </td>
                <td data-label="File" className="path" title={path ?? undefined}>{path ?? '—'}</td>
                <td data-label="Date" className="date-cell">
                  <a data-nav href={threadHref(t.id, filters)} aria-label={`Open thread ${t.repo} PR ${t.prNumber} from ${formatDate(t.createdAt)}`}>
                    {formatDate(t.createdAt)}
                  </a>
                  <small>{relativeTime(t.createdAt)}</small>
                  <GithubLink row={row} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function ThreadList({
  state,
  retry,
  filters,
  view,
  onPage,
  onClear,
  noGitlabData = false,
  onOpenAdmin,
}: {
  state: AsyncState<Page<ThreadRow>>;
  retry: () => void;
  filters: ThreadFilters;
  view: ViewMode;
  onPage: (page: number) => void;
  onClear: () => void;
  /** True when the dataset has no GitLab thread at all. */
  noGitlabData?: boolean;
  /** Set for admins: opens Admin, where a GitLab project is connected. */
  onOpenAdmin?: () => void;
}) {
  if (state.status === 'loading') return <Loading label="Loading threads…" rows={8} />;
  if (state.status === 'error') return <ErrorState message="Could not load threads." retry={retry} />;
  const { items, total, page, pageCount } = state.data;
  if (total === 0 && noGitlabData && filters.host === 'gitlab') {
    return onOpenAdmin ? (
      <EmptyState message="No GitLab threads yet." hint="Connect a GitLab project in Admin to see them here." action={{ label: 'Open Admin', onClick: onOpenAdmin }} />
    ) : (
      <EmptyState message="No GitLab threads yet." hint="Ask an admin to connect a GitLab project to see them here." />
    );
  }
  if (total === 0) {
    return <EmptyState message="No threads match the filters." hint="Try removing a filter or searching for something else." action={{ label: 'Clear filters', onClick: onClear }} />;
  }
  return (
    <>
      <p className="count" aria-live="polite">{total} threads</p>
      <div onKeyDown={onListKeyDown}>
        {view === 'cards' ? (
          <ul className="tcards" aria-label="Threads">
            {items.map((row, i) => <Card key={row.thread.id} row={row} filters={filters} index={i} />)}
          </ul>
        ) : (
          <Table items={items} filters={filters} />
        )}
      </div>
      <nav className="pager" aria-label="Pagination">
        <button type="button" disabled={page === 0} onClick={() => onPage(page - 1)}>Previous</button>
        <span className="num">Page {page + 1} of {pageCount}</span>
        <button type="button" disabled={page >= pageCount - 1} onClick={() => onPage(page + 1)}>Next</button>
      </nav>
    </>
  );
}
