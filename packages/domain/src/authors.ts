import { DEFAULT_TOOLS, legacyTools, matchTool, type ToolConfig } from './tools';
import type { AuthorRole } from './types';

export const DEFAULT_BOT_PATTERN = DEFAULT_TOOLS[0]!.botPattern;

/**
 * `tools` is the list of scanner tools, or (legacy) a single bot pattern that configures only Aikido.
 * A login that matches an enabled tool returns 'aikido': the stored role value means "scanner bot" for every tool.
 */
export function classifyAuthor(
  login: string,
  type: string,
  tools: ToolConfig[] | string = DEFAULT_TOOLS,
): AuthorRole {
  const list = typeof tools === 'string' ? legacyTools(tools) : tools;
  if (matchTool(login, list, type)) return 'aikido';
  if (type === 'Bot' || login.toLowerCase().endsWith('[bot]')) return 'other_bot';
  return 'dev';
}
