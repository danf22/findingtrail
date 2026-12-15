import { DEFAULT_TOOLS, type ToolConfig } from './tools';

/** A GitLab user that posts a scanner's comments without being flagged as a bot by GitLab (Snyk, for example). */
export interface GitlabScannerAccount {
  /** Exact GitLab username (not the display name). Compared case-insensitively. */
  username: string;
  /** One of the known tool ids. */
  tool: string;
}

/** Same limits as the `app_config.gitlab_scanner_accounts` CHECK constraint. */
export const MAX_GITLAB_SCANNER_ACCOUNTS = 50;
export const MAX_GITLAB_USERNAME_LENGTH = 255;
/** Letters, digits, `_`, `.` and `-`; the first character is a letter, digit or `_` (covers service accounts such as `service_account_project_1_ab12`). */
export const GITLAB_USERNAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;
export const GITLAB_ACCOUNT_TOOL_IDS: readonly string[] = DEFAULT_TOOLS.map((t) => t.id);

export type GitlabAccountsCheck = { ok: true; accounts: GitlabScannerAccount[] } | { ok: false; reason: 'shape' | 'too_many' | 'username' | 'tool' | 'duplicate' };

/** Validates untrusted JSON (the stored column or the editor state). Entries keep their order; extra keys are refused. */
export function checkGitlabScannerAccounts(value: unknown): GitlabAccountsCheck {
  if (!Array.isArray(value)) return { ok: false, reason: 'shape' };
  if (value.length > MAX_GITLAB_SCANNER_ACCOUNTS) return { ok: false, reason: 'too_many' };
  const seen = new Set<string>();
  const accounts: GitlabScannerAccount[] = [];
  for (const v of value) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return { ok: false, reason: 'shape' };
    const keys = Object.keys(v);
    const e = v as Record<string, unknown>;
    if (keys.length !== 2 || !('username' in e) || !('tool' in e)) return { ok: false, reason: 'shape' };
    if (typeof e.username !== 'string' || e.username.length > MAX_GITLAB_USERNAME_LENGTH || !GITLAB_USERNAME.test(e.username)) return { ok: false, reason: 'username' };
    if (typeof e.tool !== 'string' || !GITLAB_ACCOUNT_TOOL_IDS.includes(e.tool)) return { ok: false, reason: 'tool' };
    const key = e.username.toLowerCase();
    if (seen.has(key)) return { ok: false, reason: 'duplicate' };
    seen.add(key);
    accounts.push({ username: e.username, tool: e.tool });
  }
  return { ok: true, accounts };
}

/** The stored accounts, or an empty list when the stored value is not valid (a bad value never widens what counts as a scanner). */
export function gitlabScannerAccountsOrEmpty(value: unknown): GitlabScannerAccount[] {
  const r = checkGitlabScannerAccounts(value);
  return r.ok ? r.accounts : [];
}

/**
 * Tool list for a GitLab project: each listed username becomes an explicit account of its tool. Use it for GitLab
 * sources only; the GitHub paths keep the plain list, so a GitHub login never matches by this list.
 */
export function withGitlabAccounts(tools: ToolConfig[], accounts: GitlabScannerAccount[]): ToolConfig[] {
  if (!accounts.length) return tools;
  return tools.map((t) => {
    const own = accounts.filter((a) => a.tool === t.id).map((a) => a.username.toLowerCase());
    return own.length ? { ...t, accounts: own } : t;
  });
}
