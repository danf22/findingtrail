import { parseFinding, SCAN_PASSED_TYPE } from './parser';
import { DEFAULT_TOOLS } from './tools';
import type { ParsedFinding, ParserRules, Severity } from './types';

/**
 * Code-level parsers for tools whose comments are summaries with counts instead of one finding each.
 * Formats follow the real samples only (Snyk and SonarQube Cloud issue comments, Wiz Scan Summary).
 */

const PASSED: ParsedFinding = { type: SCAN_PASSED_TYPE, severity: 'info' };
const ORDER: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];
const rank = (s: Severity): number => {
  const i = ORDER.indexOf(s);
  return i < 0 ? ORDER.length : i;
};

/** Snyk scan engines, as named in the "Scan Engine" column. */
const SNYK_ENGINE_TYPES: Record<string, string> = {
  'open source security': 'dependencies',
  licenses: 'licenses',
  'code security': 'sast',
  secrets: 'secrets',
};

/** `| :no_entry: | Open Source Security| 0 | 3 | 2 | 0 | [ 5 issues](...) |` (Critical, High, Medium, Low). */
const SNYK_ROW = /^\|[^|]*\|\s*([^|]+?)\s*\|\s*(\d+)\s*\|\s*(\d+)\s*\|\s*(\d+)\s*\|\s*(\d+)\s*\|/gm;

function parseSnyk(body: string): ParsedFinding | null {
  if (/Snyk checks have passed/i.test(body)) return PASSED;
  if (!/Snyk checks have failed/i.test(body)) return null;
  let best: ParsedFinding | null = null;
  for (const m of body.matchAll(SNYK_ROW)) {
    const type = SNYK_ENGINE_TYPES[m[1]!.toLowerCase()];
    if (!type) continue;
    const counts = [m[2], m[3], m[4], m[5]].map(Number);
    const idx = counts.findIndex((n) => n > 0);
    if (idx < 0) continue;
    const severity = ORDER[idx]!;
    if (!best || rank(severity) < rank(best.severity)) best = { type, severity };
  }
  return best ?? { type: 'unknown', severity: 'unknown' };
}

const SONAR_SECURITY = /Security Hotspot|Security Rating|Vulnerabilit/i;
const SONAR_SEVERITY: Record<string, Severity> = {
  blocker: 'critical',
  critical: 'critical',
  major: 'medium',
  minor: 'low',
  info: 'low',
};
const SONAR_NEW_ISSUES = /\bNew (Blocker|Critical|Major|Minor|Info) Issues?\b/gi;

function parseSonarQube(body: string): ParsedFinding | null {
  if (/Quality Gate passed/i.test(body)) return PASSED;
  if (!/Quality Gate failed/i.test(body)) return null;
  const conditions = body.split(/Failed conditions/i)[1] ?? '';
  const type = SONAR_SECURITY.test(conditions) ? 'sast' : 'code_quality';
  let severity: Severity = 'unknown';
  for (const m of conditions.matchAll(SONAR_NEW_ISSUES)) {
    const s = SONAR_SEVERITY[m[1]!.toLowerCase()]!;
    if (severity === 'unknown' || rank(s) < rank(severity)) severity = s;
  }
  return { type, severity };
}

/** Wiz summary rows, by the text after the icon. `Sensitive Data` has no finding type in the samples. */
const WIZ_ROWS: [RegExp, string][] = [
  [/&ensp;Vulnerabilities\s*\|/i, 'dependencies'],
  [/&ensp;Sensitive Data\s*\|/i, 'unknown'],
  [/&ensp;Secrets\s*\|/i, 'secrets'],
  [/&ensp;IaC Misconfigurations\s*\|/i, 'iac'],
  [/&ensp;SAST Findings\s*\|/i, 'sast'],
  [/&ensp;Software Management Findings\s*\|/i, 'dependencies'],
];
const WIZ_SEVERITY_ALT = /alt="(Critical|High|Medium|Low|Info)"/gi;

function parseWizSummary(body: string): ParsedFinding | null {
  if (!/### Wiz Scan Summary/i.test(body)) return null;
  let best: ParsedFinding | null = null;
  for (const line of body.split('\n')) {
    const row = WIZ_ROWS.find(([re]) => re.test(line));
    if (!row) continue;
    // Each severity badge appears only on rows that have findings; the first badge is the highest severity.
    for (const m of line.matchAll(WIZ_SEVERITY_ALT)) {
      const severity = m[1]!.toLowerCase() as Severity;
      if (!best || rank(severity) < rank(best.severity)) best = { type: row[1], severity };
    }
  }
  return best ?? PASSED;
}

/**
 * Parses a bot comment of the given tool: first the code-level summary parser (Snyk, SonarQube Cloud, Wiz summary),
 * then the tool's rules. Returns 'unknown' instead of throwing.
 */
export function parseToolComment(
  toolId: string,
  body: string,
  rules: ParserRules = DEFAULT_TOOLS.find((t) => t.id === toolId)?.rules ?? { types: [], severities: [] },
  path?: string | null,
): ParsedFinding {
  const text = typeof body === 'string' ? body : '';
  let parsed: ParsedFinding | null = null;
  if (toolId === 'snyk') parsed = parseSnyk(text);
  else if (toolId === 'sonarqube') parsed = parseSonarQube(text);
  else if (toolId === 'wiz') parsed = parseWizSummary(text);
  return parsed ?? parseFinding(text, rules, path, toolId);
}
