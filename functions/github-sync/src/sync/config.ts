import { isParserRules, resolveTools, type ToolConfig } from '@aikido-insights/domain';
import type { Ctx } from '../context';
import type { GithubClient } from '../github/client';
export interface SyncConfig {
  /** Configured scanner tools (enabled or not), in display order. */
  tools: ToolConfig[];
  historyStart: string | null;
}
/** Per-repo working set: configuration plus the GitHub client of the repo's installation. */
export interface SyncEnv extends SyncConfig {
  gh: GithubClient;
  /** Throws `time_budget` when less than the reserve is left before the Lambda deadline. */
  guard(): void;
}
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
  };
}
