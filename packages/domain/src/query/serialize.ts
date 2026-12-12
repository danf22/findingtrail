import type { Severity } from '../types';
import { REPLY_LABELS, type ReplyLabel } from '../ai/types';
import { CODE_HOSTS, type CodeHost, type ThreadFilters } from './types';
const STRING_KEYS = ['repo', 'tool', 'from', 'to', 'type', 'prAuthor', 'devResponder', 'text'] as const;
const BOOL_KEYS = ['resolved', 'hasDevReply', 'mergedWithOpenFinding', 'findingsOnly'] as const;
const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low', 'info', 'unknown'];
const PR_STATES = ['open', 'merged', 'closed'] as const;
/** Serializes filters to a query string (without the leading ?) so a drill-down is a link. */
export function filtersToSearch(f: ThreadFilters): string {
  const p = new URLSearchParams();
  for (const k of STRING_KEYS) if (f[k]) p.set(k, f[k]!);
  for (const k of BOOL_KEYS) if (f[k] !== undefined) p.set(k, f[k] ? '1' : '0');
  if (f.severity) p.set('severity', f.severity);
  if (f.prState) p.set('prState', f.prState);
  if (f.classification) p.set('classification', f.classification);
  if (f.pr !== undefined) p.set('pr', String(f.pr));
  if (f.host) p.set('host', f.host);
  return p.toString();
}
export function filtersFromSearch(search: string): ThreadFilters {
  const p = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const f: ThreadFilters = {};
  for (const k of STRING_KEYS) {
    const v = p.get(k);
    if (v) f[k] = v;
  }
  for (const k of BOOL_KEYS) {
    const v = p.get(k);
    if (v === '1') f[k] = true;
    else if (v === '0') f[k] = false;
  }
  const sev = p.get('severity');
  if (sev && (SEVERITIES as string[]).includes(sev)) f.severity = sev as Severity;
  const st = p.get('prState');
  if (st && (PR_STATES as readonly string[]).includes(st)) f.prState = st as (typeof PR_STATES)[number];
  const cl = p.get('classification');
  if (cl && (REPLY_LABELS as readonly string[]).includes(cl)) f.classification = cl as ReplyLabel;
  const pr = p.get('pr');
  if (pr && /^\d+$/.test(pr)) f.pr = Number(pr);
  const host = p.get('host');
  if (host && (CODE_HOSTS as readonly string[]).includes(host)) f.host = host as CodeHost;
  return f;
}
