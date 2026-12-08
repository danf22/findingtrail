import { describe, expect, it } from 'vitest';
import { buildConversationThreads, buildInlineThreads } from './threads';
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
