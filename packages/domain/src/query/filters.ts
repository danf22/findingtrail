import { needsClassification } from '../ai/prompt';
import { maskSecrets } from '../masking';
import { NON_FINDING_TYPES } from '../parser';
import { isResolvable, repoHost, type ThreadFilters, type ThreadRow } from './types';
/** Searches the already-masked body, the path, the type and the PR title. */
export function searchText(row: ThreadRow, text: string): boolean {
  const terms = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const haystack = [
    row.thread.path ?? '',
    row.thread.findingType,
    row.pr?.title ?? '',
    ...row.comments.filter((c) => !c.deleted).map((c) => maskSecrets(c.body)),
  ]
    .join('\n')
    .toLowerCase();
  return terms.every((t) => haystack.includes(t));
}
export function matchesFilters(row: ThreadRow, f: ThreadFilters): boolean {
  const { thread: t, pr } = row;
  if (f.repo !== undefined && t.repo !== f.repo) return false;
  if (f.tool !== undefined && t.tool !== f.tool) return false;
  if (f.host !== undefined && repoHost(t.repo) !== f.host) return false;
  const day = t.createdAt.slice(0, 10);
  if (f.from && day < f.from) return false;
  if (f.to && day > f.to) return false;
  if (f.type !== undefined && t.findingType !== f.type) return false;
  if (f.findingsOnly && NON_FINDING_TYPES.includes(t.findingType)) return false;
  if (f.severity !== undefined && t.severity !== f.severity) return false;
  if (f.resolved !== undefined && (!isResolvable(t) || t.resolved !== f.resolved)) return false;
  if (f.hasDevReply !== undefined && (t.firstDevReplyAt !== null) !== f.hasDevReply) return false;
  if (f.prAuthor !== undefined && pr?.author !== f.prAuthor) return false;
  if (f.devResponder !== undefined && !row.comments.some((c) => c.role === 'dev' && !c.deleted && c.author === f.devResponder)) {
    return false;
  }
  if (f.prState !== undefined && pr?.state !== f.prState) return false;
  if (f.mergedWithOpenFinding !== undefined) {
    const flagged = !!pr?.mergedWithOpenFinding && isResolvable(t) && !t.resolved;
    if (flagged !== f.mergedWithOpenFinding) return false;
  }
  if (f.classification !== undefined && row.classification?.label !== f.classification) return false;
  if (f.unclassified && !needsClassification(row)) return false;
  if (f.pr !== undefined && t.prNumber !== f.pr) return false;
  if (f.text && !searchText(row, f.text)) return false;
  return true;
}
export function applyFilters(rows: ThreadRow[], filters: ThreadFilters): ThreadRow[] {
  return rows.filter((r) => matchesFilters(r, filters));
}
