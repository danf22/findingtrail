import { DEFAULT_BOT_PATTERN, DEFAULT_PARSER_RULES, type ParserRules } from '@aikido-insights/domain';
import type { Ctx } from '../context';
import type { GithubClient } from '../github/client';
export interface SyncConfig {
  botPattern: string;
  rules: ParserRules;
  historyStart: string | null;
}
/** Per-repo working set: configuration plus the GitHub client of the repo's installation. */
export interface SyncEnv extends SyncConfig {
  gh: GithubClient;
  /** Throws `time_budget` when less than the reserve is left before the Lambda deadline. */
  guard(): void;
}
const isRules = (v: unknown): v is ParserRules =>
  typeof v === 'object' && v !== null && Array.isArray((v as ParserRules).types) && Array.isArray((v as ParserRules).severities);
/** Reads `app_config` (bot pattern, parser rules, history start); unset values fall back to the domain defaults. */
export async function loadSyncConfig(ctx: Ctx): Promise<SyncConfig> {
  const res = await ctx.service.from('app_config').select('*');
  if (res.error) throw new Error('db_error');
  const row = res.data?.[0] ?? {};
  return {
    botPattern: typeof row.bot_pattern === 'string' && row.bot_pattern ? row.bot_pattern : DEFAULT_BOT_PATTERN,
    rules: isRules(row.parser_rules) ? row.parser_rules : DEFAULT_PARSER_RULES,
    historyStart: typeof row.history_start === 'string' ? row.history_start : null,
  };
}
