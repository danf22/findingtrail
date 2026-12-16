import { DEFAULT_PARSER_RULES } from './parser';
import type { ParserRules } from './types';

/** A scanner tool whose bot comments are tracked (Aikido, Snyk, Wiz, SonarQube Cloud, Dependabot, ...). */
export interface ToolConfig {
  /** Stable id stored in `threads.tool`, e.g. 'snyk'. */
  id: string;
  /** Display name. */
  name: string;
  /** Regular expression (case-insensitive) matched against the bot login. */
  botPattern: string;
  enabled: boolean;
  /** true when the comment formats were checked against real samples. */
  verified: boolean;
  rules: ParserRules;
  /**
   * Lower-case GitLab usernames that count as this tool's scanner without matching `botPattern`. Never stored: it is
   * filled in at run time from `app_config.gitlab_scanner_accounts`, for GitLab projects only (see `withGitlabAccounts`).
   */
  accounts?: string[];
}

export const DEFAULT_TOOL_ID = 'aikido';

const NO_RULES: ParserRules = { types: [], severities: [] };

/**
 * Wiz inline comments: severity comes from the badge `alt="Critical|High|Medium|Low"`, the type from the hidden
 * `WizRule-*` marker. SAST and Secrets inline comments were not observed, so they have no rule.
 */
const WIZ_RULES: ParserRules = {
  types: [
    { value: 'licenses', pattern: 'Software Management Finding - Software License' },
    { value: 'iac', pattern: 'WizRule-IaC' },
    { value: 'dependencies', pattern: 'WizRule-Vulnerability' },
    { value: 'dependencies', pattern: 'WizRule-SoftwareManagement' },
  ],
  severities: [
    { value: 'critical', pattern: 'alt="Critical"' },
    { value: 'high', pattern: 'alt="High"' },
    { value: 'medium', pattern: 'alt="Medium"' },
    { value: 'low', pattern: 'alt="Low"' },
  ],
};

/** Dependabot posts no finding comments; any comment text counts as a dependency item. The sync Lambda sets the severity from the advisories the PR fixes. */
const DEPENDABOT_RULES: ParserRules = {
  types: [{ value: 'dependencies', pattern: '\\S' }],
  severities: [],
};

/**
 * Default tools, in display order. Dependabot is disabled by default: a login that is
 * `other_bot` today would otherwise start opening threads.
 */
export const DEFAULT_TOOLS: ToolConfig[] = [
  { id: 'aikido', name: 'Aikido', botPattern: '^aikido[\\w-]*(\\[bot\\])?$', enabled: true, verified: true, rules: DEFAULT_PARSER_RULES },
  { id: 'snyk', name: 'Snyk', botPattern: '^snyk(-io|-bot)?(\\[bot\\])?$', enabled: true, verified: true, rules: NO_RULES },
  // Wiz logins are per tenant (wiz-152e361169[bot], wiz-demo-tenant-app[bot], wiz4wiz[bot], ...).
  { id: 'wiz', name: 'Wiz', botPattern: '^([\\w-]*-)?wiz[\\w-]*\\[bot\\]$', enabled: true, verified: true, rules: WIZ_RULES },
  // Observed login: sonarqubecloud[bot].
  { id: 'sonarqube', name: 'SonarQube Cloud', botPattern: '^(sonarqube?cloud|sonarcloud)(\\[bot\\])?$', enabled: true, verified: true, rules: NO_RULES },
  { id: 'dependabot', name: 'Dependabot', botPattern: '^dependabot(\\[bot\\])?$', enabled: false, verified: true, rules: DEPENDABOT_RULES },
  // Continuum opens fix PRs and posts no comments: the finding is read from the PR description (see continuum.ts).
  // Observed logins: aws-continuum[bot], and continuum-beta-iad[bot] (the beta app, same PR description format).
  { id: 'continuum', name: 'AWS Continuum', botPattern: '^(aws-continuum|continuum-beta-[a-z0-9]+)\\[bot\\]$', enabled: true, verified: true, rules: NO_RULES },
];
/** Tools whose finding is the pull request itself (one thread per PR) instead of a comment. */
export const PULL_REQUEST_TOOL_IDS: readonly string[] = ['continuum'];
export const isPullRequestTool = (id: string): boolean => PULL_REQUEST_TOOL_IDS.includes(id);

export const toolById = (tools: ToolConfig[], id: string): ToolConfig | undefined => tools.find((t) => t.id === id);

/** Case-insensitive regex test; an invalid pattern falls back to a literal, case-insensitive `includes`. */
export function loginMatches(login: string, pattern: string): boolean {
  try {
    return new RegExp(pattern, 'i').test(login);
  } catch {
    return login.toLowerCase().includes(pattern.toLowerCase());
  }
}

/**
 * True when the comment author is a bot account. GitHub reports `user.type === 'Bot'` for Apps (their logins end in
 * `[bot]`, a suffix no user can register); GitLab sets `author.bot` for project and group access-token bots.
 */
export const isBotAuthor = (login: string, authorType: string): boolean =>
  authorType === 'Bot' || login.toLowerCase().endsWith('[bot]');

/**
 * First enabled tool that claims the login of a bot author; undefined for humans and unmatched bots. A tool that
 * lists the login in `accounts` (exact, case-insensitive) wins over a bot pattern match; otherwise the pattern decides.
 */
export function matchTool(login: string, tools: ToolConfig[], authorType: string): ToolConfig | undefined {
  if (!isBotAuthor(login, authorType)) return undefined;
  const lower = login.toLowerCase();
  return tools.find((t) => t.enabled && t.accounts?.includes(lower)) ?? tools.find((t) => t.enabled && loginMatches(login, t.botPattern));
}
/** Tool list for the legacy single-pattern API: only Aikido matches, with the given pattern. */
export function legacyTools(pattern: string): ToolConfig[] {
  return [{ ...DEFAULT_TOOLS[0]!, botPattern: pattern }];
}

const isRuleList = (v: unknown): boolean =>
  Array.isArray(v) &&
  v.every((r) => !!r && typeof r === 'object' && typeof (r as { value?: unknown }).value === 'string' && typeof (r as { pattern?: unknown }).pattern === 'string');

export const isParserRules = (v: unknown): v is ParserRules =>
  !!v && typeof v === 'object' && isRuleList((v as ParserRules).types) && isRuleList((v as ParserRules).severities);

function isToolConfig(v: unknown): v is ToolConfig {
  if (!v || typeof v !== 'object') return false;
  const t = v as Record<string, unknown>;
  return (
    typeof t.id === 'string' &&
    t.id !== '' &&
    typeof t.name === 'string' &&
    typeof t.botPattern === 'string' &&
    typeof t.enabled === 'boolean' &&
    typeof t.verified === 'boolean' &&
    isParserRules(t.rules)
  );
}

/**
 * Builds the effective tool list from the stored `app_config.tools` (any JSON): invalid entries and duplicate ids are
 * dropped, default tools missing from it are appended. When Aikido is not stored, the legacy `bot_pattern` and
 * `parser_rules` columns configure it.
 */
export function resolveTools(
  stored: unknown,
  legacyBotPattern?: string | null,
  legacyAikidoRules?: ParserRules | null,
): ToolConfig[] {
  const out: ToolConfig[] = [];
  if (Array.isArray(stored)) {
    // `accounts` is run-time only: a stored value is dropped so the column is the single source.
    for (const t of stored) {
      if (!isToolConfig(t) || out.some((o) => o.id === t.id)) continue;
      const { accounts: _runtimeOnly, ...tool } = t;
      out.push(tool);
    }
  }
  for (const d of DEFAULT_TOOLS) {
    if (out.some((o) => o.id === d.id)) continue;
    if (d.id === DEFAULT_TOOL_ID) {
      out.push({
        ...d,
        botPattern: legacyBotPattern || d.botPattern,
        rules: isParserRules(legacyAikidoRules) ? legacyAikidoRules : d.rules,
      });
    } else out.push(d);
  }
  return out;
}

/** Display name of a tool id; falls back to the id for tools that are no longer configured. */
export const toolName = (tools: ToolConfig[], id: string): string => toolById(tools, id)?.name ?? id;
