import type { AuthorRole } from './types';

export const DEFAULT_BOT_PATTERN = 'aikido';

export function classifyAuthor(
  login: string,
  type: string,
  pattern: string = DEFAULT_BOT_PATTERN,
): AuthorRole {
  let isAikido = false;
  try {
    isAikido = new RegExp(pattern, 'i').test(login);
  } catch {
    isAikido = login.toLowerCase().includes(pattern.toLowerCase());
  }
  if (isAikido) return 'aikido';
  if (type === 'Bot' || login.toLowerCase().endsWith('[bot]')) return 'other_bot';
  return 'dev';
}
