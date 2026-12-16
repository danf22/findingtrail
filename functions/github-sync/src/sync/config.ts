import { authorRules, gitlabScannerAccountsOrEmpty, nonDeveloperAccountsOrEmpty, type AuthorRules, isParserRules, resolveTools, type GitlabScannerAccount, type ToolConfig } from '@findingtrail/domain';
import type { Ctx } from '../context';
import type { GithubClient } from '../github/client';
export interface SyncConfig {
  /** Configured scanner tools (enabled or not), in display order. */
  tools: ToolConfig[];
  historyStart: string | null;
  /** GitLab usernames read as scanners of a tool although GitLab does not flag them as bots. GitLab sources only. */
  gitlabAccounts: GitlabScannerAccount[];
  /** Usernames an admin marked as not developers (GitHub and GitLab). Their comments are never developer replies. */
  nonDevelopers: string[];
}
/** Per-repo working set: configuration plus the GitHub client of the repo's installation. */
export interface SyncEnv extends SyncConfig {
  gh: GithubClient;
  /** Throws `time_budget` when less than the reserve is left before the Lambda deadline. */
  guard(): void;
  /** Set by the GitLab sync: GitLab reserved bot usernames are then not developers. */
  gitlab?: boolean;
}

/** Author rules of a working set: the admin list, plus the GitLab reserved names on GitLab. */
export const authorRulesOf = (env: Pick<SyncEnv, 'nonDevelopers' | 'gitlab'>): AuthorRules => authorRules(env.nonDevelopers ?? [], env.gitlab === true);
/** Reads `app_config` (tools, legacy bot pattern and parser rules, history start); unset values fall back to the domain defaults. */
export async function loadSyncConfig(ctx: Ctx): Promise<SyncConfig> {
  const res = await ctx.service.from('app_config').select('*');
  if (res.error) throw new Error('db_error');
  const row = res.data?.[0] ?? {};
  return {
    tools: resolveTools(
      row.tools,
      typeof row.bot_pattern === 'string' ? row.bot_pattern : null,
      isParserRules(row.parser_rules) ? row.parser_rules : null,
    ),
    historyStart: typeof row.history_start === 'string' ? row.history_start : null,
    gitlabAccounts: gitlabScannerAccountsOrEmpty(row.gitlab_scanner_accounts),
    nonDevelopers: nonDeveloperAccountsOrEmpty(row.non_developer_accounts),
  };
}
