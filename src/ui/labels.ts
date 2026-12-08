import type { Severity } from '@aikido-insights/domain';

export const SEVERITY_LABEL: Record<Severity, string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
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
  unknown: 'Unknown',
};
export const typeLabel = (t: string) => TYPE_LABEL[t] ?? t;

export const formatDate = (iso: string) =>
  iso ? new Date(iso).toLocaleDateString('en-US', { timeZone: 'UTC' }) : '';
export const formatDateTime = (iso: string) =>
  iso ? new Date(iso).toLocaleString('en-US', { timeZone: 'UTC' }) + ' UTC' : '';

/** Only http(s): avoids javascript: links in external data. */
export const safeUrl = (u: string | undefined | null): string | null => (u && /^https?:\/\//i.test(u) ? u : null);
