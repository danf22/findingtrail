import { describe, expect, it } from 'vitest';
import { buildConversationThreads, buildInlineThreads, conversationThreadId } from './threads';
import type { GithubComment } from './types';
import inline from '../tests/fixtures/inline-with-replies.json';
import otherBot from '../tests/fixtures/other-bot.json';
import conversation from '../tests/fixtures/conversation.json';
import deleted from '../tests/fixtures/deleted.json';

describe('buildInlineThreads', () => {
  it('builds one thread per Aikido root with its replies', () => {
    const threads = buildInlineThreads(inline as GithubComment[]);
    expect(threads).toHaveLength(1);
    expect(threads[0].comments.map((c) => c.id)).toEqual([1, 2, 3]);
    expect(threads[0].path).toBe('src/db.ts');
    expect(threads[0].firstDevReplyAt).toBe('2025-01-01T12:00:00Z');
    expect(threads[0].approximate).toBe(false);
  });
  it('other_bot does not set firstDevReplyAt', () => {
    const [t] = buildInlineThreads(otherBot as GithubComment[]);
    expect(t.comments).toHaveLength(3);
    expect(t.firstDevReplyAt).toBeNull();
  });
  it('tolerates deleted comments', () => {
    const [t] = buildInlineThreads(deleted as GithubComment[]);
    expect(t.firstDevReplyAt).toBe('2025-04-01T11:00:00Z');
  });
});

describe('buildConversationThreads', () => {
  const threads = buildConversationThreads(conversation as GithubComment[]);
  it('one thread per PR with Aikido, approximate', () => {
    expect(threads).toHaveLength(1);
    expect(threads[0].prNumber).toBe(7);
    expect(threads[0].approximate).toBe(true);
  });
  it('excludes devs before the first Aikido comment', () => {
    expect(threads[0].comments.map((c) => c.id)).toEqual([21, 22, 23]);
    expect(threads[0].firstDevReplyAt).toBe('2025-03-01T11:00:00Z');
  });
});
describe('multi-tool threads', () => {
  const c = (id: number, author: string, at: string, extra: Partial<GithubComment> = {}): GithubComment => ({
    id,
    kind: 'conversation',
    repo: 'org/api',
    prNumber: 9,
    author,
    authorType: author.endsWith('[bot]') ? 'Bot' : 'User',
    body: 'x',
    createdAt: `2025-06-01T${at}:00Z`,
    ...extra,
  });
  const comments = [
    c(1, 'dev-ana', '08:00'),
    c(2, 'snyk-io[bot]', '09:00'),
    c(3, 'dev-ana', '09:30'),
    c(4, 'sonarqubecloud[bot]', '10:00'),
    c(5, 'codecov[bot]', '10:15'),
    c(6, 'dev-luis', '10:30'),
    c(7, 'aikido-security[bot]', '11:00'),
    c(8, 'snyk-io[bot]', '12:00', { body: 'second snyk comment' }),
  ];
  const threads = buildConversationThreads(comments);
  const ids = (tool: string) => threads.find((t) => t.tool === tool)?.comments.map((x) => x.id);
  it('does not merge two tools on one PR, with separate ids', () => {
    expect(threads.map((t) => t.id).sort()).toEqual([
      'org/api#9:conversation',
      'org/api#9:conversation:snyk',
      'org/api#9:conversation:sonarqube',
    ]);
    expect(threads.every((t) => t.kind === 'conversation' && t.approximate)).toBe(true);
  });
  it('a comment lands in exactly one thread and earlier ones are dropped', () => {
    const all = threads.flatMap((t) => t.comments.map((x) => x.id));
    expect(new Set(all).size).toBe(all.length);
    expect(all).not.toContain(1);
    expect(ids('snyk')).toEqual([2, 3, 8]);
    expect(ids('sonarqube')).toEqual([4, 5, 6]);
    expect(ids('aikido')).toEqual([7]);
  });
  it('a dev comment goes to the tool whose latest comment precedes it', () => {
    expect(threads.find((t) => t.tool === 'snyk')!.firstDevReplyAt).toBe('2025-06-01T09:30:00Z');
    expect(threads.find((t) => t.tool === 'sonarqube')!.firstDevReplyAt).toBe('2025-06-01T10:30:00Z');
    expect(threads.find((t) => t.tool === 'aikido')!.firstDevReplyAt).toBeNull();
  });
  it('keeps the legacy aikido id and builds ids per tool', () => {
    expect(conversationThreadId('o/r', 3, 'aikido')).toBe('o/r#3:conversation');
    expect(conversationThreadId('o/r', 3, 'wiz')).toBe('o/r#3:conversation:wiz');
    expect(buildConversationThreads(conversation as GithubComment[])[0].tool).toBe('aikido');
  });
  it('inline roots from different tools become separate threads with their tool', () => {
    const inlineComments: GithubComment[] = [
      { id: 1, kind: 'inline', repo: 'o/r', prNumber: 1, author: 'wiz-demo-tenant-app[bot]', authorType: 'Bot', body: 'w', createdAt: '2025-06-01T10:00:00Z', path: 'a.tf', line: 1 },
      { id: 2, kind: 'inline', repo: 'o/r', prNumber: 1, author: 'aikido-security[bot]', authorType: 'Bot', body: 'a', createdAt: '2025-06-01T10:01:00Z', path: 'a.tf', line: 1 },
      { id: 3, kind: 'inline', repo: 'o/r', prNumber: 1, author: 'dev-ana', authorType: 'User', body: 'r', createdAt: '2025-06-01T11:00:00Z', inReplyToId: 1 },
      { id: 4, kind: 'inline', repo: 'o/r', prNumber: 1, author: 'dependabot[bot]', authorType: 'Bot', body: 'd', createdAt: '2025-06-01T10:02:00Z' },
    ];
    const t = buildInlineThreads(inlineComments);
    expect(t.map((x) => [x.id, x.tool])).toEqual([
      ['o/r#1:inline:1', 'wiz'],
      ['o/r#1:inline:2', 'aikido'],
    ]);
    expect(t[0].comments.map((x) => x.id)).toEqual([1, 3]);
    expect(t[0].firstDevReplyAt).toBe('2025-06-01T11:00:00Z');
  });
});
describe('scanner identity needs a bot author', () => {
  const base = { kind: 'inline' as const, repo: 'org/api', prNumber: 1, body: '**High** | x', createdAt: '2025-01-01T00:00:00Z', inReplyToId: null };
  it('ignores comments from a human whose login matches a scanner', () => {
    const fake = [{ ...base, id: 1, author: 'aikido-security', authorType: 'User' }];
    expect(buildInlineThreads(fake)).toEqual([]);
    expect(buildConversationThreads(fake.map((c) => ({ ...c, kind: 'conversation' as const })))).toEqual([]);
  });
  it('still opens a thread for the real bot', () => {
    expect(buildInlineThreads([{ ...base, id: 2, author: 'aikido-security[bot]', authorType: 'Bot' }])).toHaveLength(1);
  });
});
