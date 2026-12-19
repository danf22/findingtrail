import type { ParsedFinding, ParserRules, Severity } from './types';
/**
 * Default rules, checked in order (first match wins). They follow the comment formats
 * that Aikido posts on pull requests:
 * - findings: `**<title>** - <severity> severity`, then a description;
 * - package vulnerabilities: `**AIKIDO-2026-963596 in <package>** - low severity`;
 * - AutoFix notices: "Aikido's automated cron job opened a newer AutoFix ...";
 * - AI code review: free text with no bold title and no severity.
 */
export const DEFAULT_PARSER_RULES: ParserRules = {
  types: [
    { value: 'autofix', pattern: 'opened a newer autofix|\\[aikido\\] fix \\d+' },
    { value: 'secrets', pattern: 'secret|hardcoded (credential|password|key)|leaked (credential|token|key)' },
    {
      value: 'dependencies',
      pattern: '\\baikido-\\d{4}-\\d+\\b|\\bcve-\\d{4}-\\d+|\\bghsa-|dependenc|outdated package|open source|vulnerable (package|version)',
    },
    {
      value: 'iac',
      pattern:
        'iac|terraform|cloudformation|dockerfile|infrastructure as code|dnssec|\\bimds(v2)?\\b|\\bec2\\b|security group|s3 bucket|kubernetes|helm chart',
    },
    { value: 'sast', pattern: 'sast|injection|xss|ssrf|insecure|vulnerab|v-html|path traversal|deserializ' },
    { value: 'licenses', pattern: 'licen[sc]e' },
  ],
  severities: [
    { value: 'critical', pattern: 'critical' },
    { value: 'high', pattern: '\\bhigh\\b' },
    { value: 'medium', pattern: 'medium|moderate' },
    { value: 'low', pattern: '\\blow\\b' },
  ],
};
/** Explicit severity label, as in `- high severity`. It wins over words found in the description. */
const SEVERITY_LABEL = /\b(critical|high|medium|low)\s+severity\b/i;
/** Finding type of Aikido Zen firewall update PRs: routine upgrades, not security findings. */
export const ZEN_UPDATE_TYPE = 'zen_update';
/** Finding type of a "scan passed" summary (Snyk, SonarQube Cloud, Wiz): there is nothing to fix. */
export const SCAN_PASSED_TYPE = 'scan_passed';
/** Snyk "Merge Risk" review of an upgrade PR: how likely the upgrade breaks the code, not a vulnerability. */
export const UPGRADE_RISK_TYPE = 'upgrade_risk';
/** Dependabot PR that fixes no known advisory: a routine version update. */
export const DEPENDENCY_UPDATE_TYPE = 'dependency_update';
/** The scanner could not analyse the PR (SonarQube Cloud "The last analysis has failed"). */
export const SCAN_ERROR_TYPE = 'scan_error';
/** A bot notice about the PR itself (Aikido "Closed by Aikido: a new AutoFix has been created"), not a finding. */
export const STATUS_UPDATE_TYPE = 'status_update';
/** Types that are not security findings; metrics and the `findingsOnly` filter skip them. */
export const NON_FINDING_TYPES: readonly string[] = [ZEN_UPDATE_TYPE, SCAN_PASSED_TYPE, UPGRADE_RISK_TYPE, DEPENDENCY_UPDATE_TYPE, SCAN_ERROR_TYPE, STATUS_UPDATE_TYPE];
/** Comment text of a Zen update PR. Checked before the configurable rules so it wins over AutoFix. */
const ZEN_UPDATE = /updates aikido zen|update zen firewall/i;
/** Aikido closing its own AutoFix PR in favour of a newer one. Checked before the rules, like the Zen update. */
const AUTOFIX_CLOSED = /^\s*closed by aikido\b/i;
/** Title of a Zen update PR, as in "[Aikido] Update Zen firewall to 1.8.46". */
const ZEN_UPDATE_TITLE = /\bupdate zen firewall\b/i;
/** Files that hold infrastructure as code. */
const IAC_PATH = /(\.tf|\.tfvars|\.hcl|dockerfile|\.ya?ml|\.template\.json|\.bicep)$/i;
/** Aikido findings open with a bold title; AI code review comments do not. */
const HAS_TITLE = /^\s*\*\*[^*]+\*\*/;
/**
 * Aikido AI code review comments never carry a severity badge. They either have an "AI Reasoning" section
 * or a plain sentence followed by a "Feedback" block that explains the `@AikidoSec feedback:` command.
 */
const AI_REASONING = /\*\*:sparkles:\s*AI Reasoning\*\*/i;
const FEEDBACK_SUMMARY = /<summary>\s*Feedback\s*<\/summary>/i;
const FEEDBACK_COMMAND = '@aikidosec feedback:';
/**
 * True for an Aikido AI code review comment. The "Feedback" case needs the summary and, after it, the command text.
 * It is checked in two steps because a single pattern with `[\s\S]*` between them backtracks quadratically (ReDoS)
 * on a comment that repeats the summary many times and never has the command.
 */
function isAiReview(text: string): boolean {
  if (AI_REASONING.test(text)) return true;
  const m = FEEDBACK_SUMMARY.exec(text);
  return m !== null && text.slice(m.index + m[0].length).toLowerCase().includes(FEEDBACK_COMMAND);
}
function firstMatch<T extends string>(body: string, rules: { value: T; pattern: string }[]): T | null {
  for (const r of rules) {
    try {
      if (new RegExp(r.pattern, 'i').test(body)) return r.value;
    } catch {
      // invalid rule: ignored
    }
  }
  return null;
}
/**
 * Extracts the finding type and severity; returns 'unknown' instead of throwing.
 * `path` is the file of an inline comment, used to recognize infrastructure-as-code files.
 * The Zen, `code_quality` and IaC-path heuristics only apply to Aikido; other tools use only their rules.
 */
export function parseFinding(
  body: string,
  rules: ParserRules = DEFAULT_PARSER_RULES,
  path?: string | null,
  toolId: string = 'aikido',
): ParsedFinding {
  const text = typeof body === 'string' ? body : '';
  const label = SEVERITY_LABEL.exec(text)?.[1]?.toLowerCase() as Severity | undefined;
  const aikido = toolId === 'aikido';
  if (aikido && ZEN_UPDATE.test(text)) return { type: ZEN_UPDATE_TYPE, severity: 'info' };
  if (aikido && AUTOFIX_CLOSED.test(text)) return { type: STATUS_UPDATE_TYPE, severity: 'info' };
  let type = firstMatch(text, rules.types);
  if (aikido && !type && path && IAC_PATH.test(path)) type = 'iac';
  if (aikido && !type && text.trim() !== '' && !HAS_TITLE.test(text)) type = 'code_quality';
  const aiReview = aikido && !HAS_TITLE.test(text) && isAiReview(text);
  return {
    type: type ?? 'unknown',
    severity: label ?? (aiReview ? 'info' : ((firstMatch(text, rules.severities) ?? 'unknown') as Severity)),
  };
}

/** Severity named in an AutoFix PR title, as in "Fix 1 critical issue in ..."; null when the title gives none. */
const TITLE_SEVERITY = /\bfix\s+\d+\s+(critical|high|medium|low)\s+issues?\b/i;
export function severityFromPrTitle(title: string | null | undefined): Severity | null {
  if (typeof title !== 'string') return null;
  return (TITLE_SEVERITY.exec(title)?.[1]?.toLowerCase() as Severity | undefined) ?? null;
}
/** Severity cells of the CVE table in an AutoFix PR description, as in `| <pre>HIGH</pre> |`. */
const BODY_SEVERITY = /<pre>\s*(CRITICAL|HIGH|MEDIUM|LOW)\s*<\/pre>/gi;
const RANK: Severity[] = ['critical', 'high', 'medium', 'low'];
/** Highest severity listed in an AutoFix PR description; null when it lists none. */
export function severityFromPrBody(body: string | null | undefined): Severity | null {
  if (typeof body !== 'string') return null;
  let best: number | null = null;
  for (const m of body.matchAll(BODY_SEVERITY)) {
    const i = RANK.indexOf(m[1]!.toLowerCase() as Severity);
    if (i >= 0 && (best === null || i < best)) best = i;
  }
  return best === null ? null : RANK[best]!;
}
/**
 * AutoFix findings on a Zen update PR become `zen_update`. For other AutoFix findings whose comment gives no severity, falls back to the severity in the PR
 * title, then to the highest severity in the PR description's CVE table.
 */
export function withPrTitleSeverity(
  finding: ParsedFinding,
  prTitle: string | null | undefined,
  prBody?: string | null,
): ParsedFinding {
  if (finding.type === 'autofix' && typeof prTitle === 'string' && ZEN_UPDATE_TITLE.test(prTitle)) {
    return { type: ZEN_UPDATE_TYPE, severity: 'info' };
  }
  if (finding.type !== 'autofix' || finding.severity !== 'unknown') return finding;
  const fromPr = severityFromPrTitle(prTitle) ?? severityFromPrBody(prBody);
  return fromPr ? { ...finding, severity: fromPr } : finding;
}
