import type { ReplyLabel, Severity } from '@findingtrail/domain';

export const SEVERITY_LABEL: Record<Severity, string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  info: 'Informational',
  unknown: 'Unknown',
};
export const SEVERITIES = Object.keys(SEVERITY_LABEL) as Severity[];

export const PR_STATE_LABEL = { open: 'Open', merged: 'Merged', closed: 'Closed' } as const;

export const TYPE_LABEL: Record<string, string> = {
  secrets: 'Secrets',
  sast: 'SAST',
  dependencies: 'Dependencies',
  iac: 'IaC',
  licenses: 'Licenses',
  code_quality: 'Code quality',
  autofix: 'AutoFix',
  zen_update: 'Zen update',
  scan_passed: 'Scan passed',
  scan_error: 'Scan error',
  upgrade_risk: 'Upgrade risk',
  dependency_update: 'Dependency update',
  status_update: 'Status update',
  unknown: 'Unknown',
};
export const TOOL_LABEL: Record<string, string> = {
  aikido: 'Aikido',
  snyk: 'Snyk',
  wiz: 'Wiz Code',
  sonarqube: 'SonarQube Cloud',
  dependabot: 'Dependabot',
  continuum: 'AWS Continuum',
};
export const toolLabel = (id: string) => TOOL_LABEL[id] ?? id;
/** GitLab repos are stored as host/group/project (three or more parts); GitHub repos as owner/repo. */
export const isGitlabRepo = (repo: string) => repo.split('/').length > 2;
export const providerName = (repo: string) => (isGitlabRepo(repo) ? 'GitLab' : 'GitHub');
export const typeLabel = (t: string) => TYPE_LABEL[t] ?? t;

export const formatDate = (iso: string) =>
  iso ? new Date(iso).toLocaleDateString('en-US', { timeZone: 'UTC' }) : '';
export const formatDateTime = (iso: string) =>
  iso ? new Date(iso).toLocaleString('en-US', { timeZone: 'UTC' }) + ' UTC' : '';

/** Only http(s): avoids javascript: links in external data. */
export const safeUrl = (u: string | undefined | null): string | null => (u && /^https?:\/\//i.test(u) ? u : null);
/** "3 days ago" style text for a past ISO date; falls back to the absolute date for older values. */
export function relativeTime(iso: string, now: number = Date.now()): string {
  if (!iso) return '';
  const diff = now - new Date(iso).getTime();
  if (Number.isNaN(diff) || diff < 0) return '';
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days < 60) return `${days} d ago`;
  return formatDate(iso);
}

export const CLASSIFICATION_LABEL: Record<ReplyLabel, string> = {
  false_positive: 'False positive',
  fixed: 'Fixed',
  risk_accepted: 'Risk accepted',
  question: 'Question',
  other: 'Other',
};
export const CLASSIFICATION_LABELS = Object.keys(CLASSIFICATION_LABEL) as ReplyLabel[];
