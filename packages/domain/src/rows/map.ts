import { toResolverKind } from '../authors';
import type { RowComment, RowPullRequest, RowThread } from '../query/types';
import { REPLY_LABELS, type ReplyClassification, type ReplyLabel } from '../ai/types';

type Rec = Record<string, unknown>;

const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d);
const strOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const numOrNull = (v: unknown): number | null => (typeof v === 'number' ? v : null);

export function mapThread(r: Rec): RowThread {
  return {
    id: str(r.id),
    repo: str(r.repo),
    prNumber: Number(r.pr_number ?? 0),
    kind: r.kind === 'conversation' || r.kind === 'pull_request' ? r.kind : 'inline',
    tool: str(r.tool, 'aikido'),
    path: strOrNull(r.path),
    line: numOrNull(r.line),
    findingType: str(r.finding_type, 'unknown'),
    severity: str(r.severity, 'unknown') as RowThread['severity'],
    resolved: r.resolved === true,
    resolvedBy: strOrNull(r.resolved_by),
    resolvedByKind: toResolverKind(strOrNull(r.resolved_by_kind)),
    outdated: r.outdated === true,
    firstDevReplyAt: strOrNull(r.first_dev_reply_at),
    resolvedAt: strOrNull(r.resolved_at),
    createdAt: str(r.created_at),
  };
}
export function mapPullRequest(r: Rec): RowPullRequest {
  return {
    repo: str(r.repo),
    number: Number(r.number ?? 0),
    title: str(r.title),
    author: str(r.author),
    state: str(r.state, 'open') as RowPullRequest['state'],
    url: str(r.url),
    createdAt: str(r.created_at),
    mergedAt: strOrNull(r.merged_at),
    closedAt: strOrNull(r.closed_at),
    mergedWithOpenFinding: r.merged_with_open_finding === true,
  };
}
export function mapComment(r: Rec): RowComment {
  return {
    githubId: Number(r.github_id),
    author: str(r.author),
    role: str(r.role, 'other_bot') as RowComment['role'],
    body: str(r.body),
    createdAt: str(r.created_at),
    deleted: r.deleted === true,
    url: str(r.url),
  };
}

/** Maps a `reply_classifications` row; returns null when the label is not a known one. */
export function mapClassification(r: Rec): ReplyClassification | null {
  const label = strOrNull(r.label);
  if (!label || !(REPLY_LABELS as readonly string[]).includes(label)) return null;
  const conf = typeof r.confidence === 'number' ? r.confidence : Number(r.confidence);
  return {
    label: label as ReplyLabel,
    confidence: Number.isFinite(conf) ? Math.min(1, Math.max(0, conf)) : 0,
    source: r.source === 'admin' ? 'admin' : 'ai',
    modelId: strOrNull(r.model_id),
    classifiedAt: strOrNull(r.classified_at),
    correctedBy: strOrNull(r.corrected_by),
    correctedAt: strOrNull(r.corrected_at),
  };
}
