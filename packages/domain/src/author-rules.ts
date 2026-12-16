import { GITLAB_USERNAME, MAX_GITLAB_USERNAME_LENGTH } from './gitlab-accounts';

/** Same limits as the `app_config.non_developer_accounts` CHECK constraint. */
export const MAX_NON_DEVELOPER_ACCOUNTS = 50;

export type NonDeveloperAccountsCheck = { ok: true; accounts: string[] } | { ok: false; reason: 'shape' | 'too_many' | 'username' | 'duplicate' };

/** Validates untrusted JSON (the stored column or the editor state): an array of exact usernames, unique ignoring case. */
export function checkNonDeveloperAccounts(value: unknown): NonDeveloperAccountsCheck {
  if (!Array.isArray(value)) return { ok: false, reason: 'shape' };
  if (value.length > MAX_NON_DEVELOPER_ACCOUNTS) return { ok: false, reason: 'too_many' };
  const seen = new Set<string>();
  const accounts: string[] = [];
  for (const v of value) {
    if (typeof v !== 'string' || v.length > MAX_GITLAB_USERNAME_LENGTH || !GITLAB_USERNAME.test(v)) return { ok: false, reason: 'username' };
    const key = v.toLowerCase();
    if (seen.has(key)) return { ok: false, reason: 'duplicate' };
    seen.add(key);
    accounts.push(v);
  }
  return { ok: true, accounts };
}

/** The stored accounts, or an empty list when the stored value is not valid (a bad value never changes who counts as a developer). */
export function nonDeveloperAccountsOrEmpty(value: unknown): string[] {
  const r = checkNonDeveloperAccounts(value);
  return r.ok ? r.accounts : [];
}

/**
 * GitLab reserved usernames of machine users: project access tokens (`project_<id>_bot_<random>`, older `_bot1`
 * style included), group access tokens (`group_<id>_bot_<random>`) and service accounts (`service_account_...`).
 * Matched on the whole username, case-insensitively. Use for GitLab authors only.
 */
const GITLAB_RESERVED_BOT = [/^project_[0-9]+_bot[0-9]*(_[A-Za-z0-9]+)?$/i, /^group_[0-9]+_bot[0-9]*(_[A-Za-z0-9]+)?$/i, /^service_account_/i];

export function isGitlabReservedBot(username: string): boolean {
  return GITLAB_RESERVED_BOT.some((re) => re.test(username));
}

/** Extra rules that turn an author who is not a scanner into `other_bot` instead of `dev`. */
export interface AuthorRules {
  /** Usernames (lower case) of accounts an admin marked as not developers. */
  nonDevelopers?: ReadonlySet<string>;
  /** True for GitLab authors: reserved bot usernames are not developers. */
  gitlabReserved?: boolean;
}

/** Builds the rules from the stored list. `gitlab` adds the reserved-name patterns. */
export function authorRules(nonDevelopers: readonly string[], gitlab: boolean): AuthorRules {
  return { nonDevelopers: new Set(nonDevelopers.map((u) => u.toLowerCase())), gitlabReserved: gitlab };
}
