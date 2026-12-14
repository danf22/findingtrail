import type { ParsedFinding, Severity } from './types';
export const CONTINUUM_TOOL_ID = 'continuum';
/** Only the start of a PR description is read; the severity sits right after the risk heading. */
export const MAX_PARSED_CHARS = 4096;
const HEADING = '## Risk assessment';
/** The severity line must follow the heading closely. */
const SEVERITY_WINDOW = 600;
const MAX_TITLE_CHARS = 300;
/** `**Severity: High**` on a line of its own. No nested quantifiers, so hostile input cannot backtrack. */
const SEVERITY_LINE = /^[ \t]{0,3}\*\*Severity:[ \t]{1,3}([A-Za-z]{1,12})[ \t]*\*\*[ \t]*$/m;
const SEVERITIES: Record<string, Severity> = { critical: 'critical', high: 'high', medium: 'medium', low: 'low' };
/**
 * Finding of an AWS Continuum fix PR, read from the PR description: the severity under `## Risk assessment`.
 * The type is always `sast` (a code vulnerability fix). Anything unreadable gives severity `unknown`.
 */
export function parseContinuumBody(body: string | null | undefined): ParsedFinding {
  const text = typeof body === 'string' ? body.slice(0, MAX_PARSED_CHARS) : '';
  const at = text.indexOf(HEADING);
  if (at < 0) return { type: 'sast', severity: 'unknown' };
  const start = at + HEADING.length;
  const m = SEVERITY_LINE.exec(text.slice(start, start + SEVERITY_WINDOW));
  return { type: 'sast', severity: (m && SEVERITIES[m[1]!.toLowerCase()]) || 'unknown' };
}
/** PR title without the `Continuum fix:` prefix, trimmed and capped. */
export function continuumTitle(title: string | null | undefined): string {
  const t = typeof title === 'string' ? title : '';
  return t.replace(/^Continuum fix:[ \t]*/i, '').trim().slice(0, MAX_TITLE_CHARS);
}
