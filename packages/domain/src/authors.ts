import { DEFAULT_TOOLS, legacyTools, matchTool, type ToolConfig } from './tools';
import { isGitlabReservedBot, type AuthorRules } from './author-rules';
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
  rules?: AuthorRules,
): AuthorRole {
  const list = typeof tools === 'string' ? legacyTools(tools) : tools;
  if (matchTool(login, list, type)) return 'aikido';
  if (type === 'Bot' || login.toLowerCase().endsWith('[bot]')) return 'other_bot';
  if (rules?.nonDevelopers?.has(login.toLowerCase())) return 'other_bot';
  if (rules?.gitlabReserved && isGitlabReservedBot(login)) return 'other_bot';
  return 'dev';
}

/** The two values the app reads for who resolved a thread. 'aikido' is the generic "bot" value, as for scanner tools. */
export type ResolverKind = 'aikido' | 'person';

/**
 * Normalises a stored or classified author kind to a resolver kind.
 * Any bot (scanner tool or other bot) is 'aikido'; a human, including the legacy stored value 'dev', is 'person'.
 */
export function toResolverKind(kind: string | null | undefined): ResolverKind | null {
  if (!kind) return null;
  return kind === 'aikido' || kind === 'other_bot' ? 'aikido' : 'person';
}
