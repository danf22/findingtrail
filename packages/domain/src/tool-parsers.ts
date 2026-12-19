import { parseContinuumBody } from './continuum';
import { parseFinding, SCAN_ERROR_TYPE, SCAN_PASSED_TYPE, UPGRADE_RISK_TYPE } from './parser';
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

/**
 * `| :no_entry: | Open Source Security| 0 | 3 | 2 | 0 | [ 5 issues](...) |` (Critical, High, Medium, Low). The engine cell is
 * captured whole and trimmed in code: a lazy group between two `\s*` backtracks quadratically (ReDoS) on a row of spaces.
 */
const SNYK_ROW = /^\|[^|\n]*\|([^|\n]*)\|\s*(\d+)\s*\|\s*(\d+)\s*\|\s*(\d+)\s*\|\s*(\d+)\s*\|/gm;

/** Badge of Snyk's AI review of an upgrade PR: `![Merge Risk: High](https://img.shields.io/badge/Merge%20Risk...)`. */
const SNYK_MERGE_RISK = /!\[Merge Risk:\s*(High|Medium|Low)\]/i;

function parseSnyk(body: string): ParsedFinding | null {
  if (/Snyk checks have passed/i.test(body)) return PASSED;
  // Merge Risk rates how likely an upgrade breaks the code, not a vulnerability: kept out of the finding metrics.
  if (SNYK_MERGE_RISK.test(body)) return { type: UPGRADE_RISK_TYPE, severity: 'info' };
  // "Incomplete" means an engine did not finish. Other engines can still list issues, which are read like a failed scan.
  const incomplete = /Snyk checks are incomplete/i.test(body);
  if (!incomplete && !/Snyk checks have failed/i.test(body)) return null;
  let best: ParsedFinding | null = null;
  for (const m of body.matchAll(SNYK_ROW)) {
    const type = SNYK_ENGINE_TYPES[m[1]!.trim().toLowerCase()];
    if (!type) continue;
    const counts = [m[2], m[3], m[4], m[5]].map(Number);
    const idx = counts.findIndex((n) => n > 0);
    if (idx < 0) continue;
    const severity = ORDER[idx]!;
    if (!best || rank(severity) < rank(best.severity)) best = { type, severity };
  }
  if (incomplete) return best ?? { type: SCAN_ERROR_TYPE, severity: 'info' };
  return best ?? parseSnykLegacy(body) ?? { type: 'unknown', severity: 'unknown' };
}

/** Older layout, one row per severity: `| ![](...severity-high.svg) | **High** | **2** |`. */
const SNYK_LEGACY_ROW = /^\|[^|]*\|\s*\**(Critical|High|Medium|Low)\**\s*\|\s*\**(\d+)\**\s*\|/gim;
/** The failing checks of the older layout: `:no_entry: **security/snyk** check is complete. 8 issues have been found.` */
const SNYK_LEGACY_CHECK = /:no_entry:\s*\**(security|license|code)\/snyk\**\s*check/gi;
const SNYK_CHECK_TYPES: Record<string, string> = { security: 'dependencies', license: 'licenses', code: 'sast' };

function parseSnykLegacy(body: string): ParsedFinding | null {
  let severity: Severity | null = null;
  for (const m of body.matchAll(SNYK_LEGACY_ROW)) {
    if (Number(m[2]) === 0) continue;
    const s = m[1]!.toLowerCase() as Severity;
    if (!severity || rank(s) < rank(severity)) severity = s;
  }
  if (!severity) return null;
  // The first failing check names the type; security/snyk (open source dependencies) when none is named.
  const check = [...body.matchAll(SNYK_LEGACY_CHECK)].map((m) => m[1]!.toLowerCase())[0];
  return { type: SNYK_CHECK_TYPES[check ?? 'security']!, severity };
}

const SONAR_SEVERITY: Record<string, Severity> = {
  blocker: 'critical',
  critical: 'critical',
  major: 'medium',
  minor: 'low',
  info: 'low',
};
/** Older footer: `2 New Critical Issues`. */
const SONAR_NEW_ISSUES = /\bNew (Blocker|Critical|Major|Minor|Info) Issues?\b/gi;
/**
 * SonarQube rating letters, as SonarQube defines them: E = at least one blocker, D = critical, C = major, B = minor.
 * `E Security Rating on New Code`, `C Reliability Rating on New Code`, `B Maintainability Rating on New Code`.
 */
const SONAR_RATING = /\b([A-E]) (Security|Reliability|Maintainability) Rating\b/g;
const RATING_SEVERITY: Record<string, Severity | undefined> = { E: 'critical', D: 'high', C: 'medium', B: 'low' };
/** Security Hotspots need a review and carry no priority in the comment: counted as medium. */
const SONAR_HOTSPOTS = /\b(\d+) Security Hotspots?\b/i;
/** Coverage and duplication gates are code-health thresholds, not defects. */
const SONAR_HEALTH = /% (Coverage|Duplication) on New Code\b/i;
const SONAR_ANALYSIS_FAILED = /The last analysis has failed/i;

function parseSonarQube(body: string): ParsedFinding | null {
  if (/Quality Gate passed/i.test(body)) return PASSED;
  if (SONAR_ANALYSIS_FAILED.test(body)) return { type: SCAN_ERROR_TYPE, severity: 'info' };
  if (!/Quality Gate failed/i.test(body)) return null;
  const conditions = body.split(/Failed conditions/i)[1] ?? '';
  let security = /Vulnerabilit/i.test(conditions);
  let severity: Severity = 'unknown';
  const take = (s: Severity) => {
    if (severity === 'unknown' || rank(s) < rank(severity)) severity = s;
  };
  for (const m of conditions.matchAll(SONAR_NEW_ISSUES)) take(SONAR_SEVERITY[m[1]!.toLowerCase()]!);
  for (const m of conditions.matchAll(SONAR_RATING)) {
    const s = RATING_SEVERITY[m[1]!];
    if (m[2] === 'Security') security = true;
    if (s) take(s);
  }
  const hotspots = SONAR_HOTSPOTS.exec(conditions);
  if (hotspots && Number(hotspots[1]) > 0) {
    security = true;
    take('medium');
  }
  // Only a coverage or duplication threshold failed (or that plus an unrated "N New issues"): informational.
  if (severity === 'unknown' && SONAR_HEALTH.test(conditions)) severity = 'info';
  return { type: security ? 'sast' : 'code_quality', severity };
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
  else if (toolId === 'continuum') parsed = parseContinuumBody(text);
  return parsed ?? parseFinding(text, rules, path, toolId);
}
