import { describe, expect, it } from 'vitest';
import { buildConversationThreads, buildInlineThreads } from './threads';
import type { GithubComment } from './types';
import inline from '../tests/fixtures/inline-con-respuestas.json';
import otroBot from '../tests/fixtures/otro-bot.json';
import conversacion from '../tests/fixtures/conversacion.json';
import borrado from '../tests/fixtures/borrado.json';

describe('buildInlineThreads', () => {
  it('forma un hilo por raíz de Aikido con sus respuestas', () => {
    const threads = buildInlineThreads(inline as GithubComment[]);
    expect(threads).toHaveLength(1);
    expect(threads[0].comments.map((c) => c.id)).toEqual([1, 2, 3]);
    expect(threads[0].path).toBe('src/db.ts');
    expect(threads[0].firstDevReplyAt).toBe('2025-01-01T12:00:00Z');
    expect(threads[0].approximate).toBe(false);
  });
  it('otro_bot no establece firstDevReplyAt', () => {
    const [t] = buildInlineThreads(otroBot as GithubComment[]);
    expect(t.comments).toHaveLength(3);
    expect(t.firstDevReplyAt).toBeNull();
  });
  it('tolera comentarios borrados', () => {
    const [t] = buildInlineThreads(borrado as GithubComment[]);
    expect(t.firstDevReplyAt).toBe('2025-04-01T11:00:00Z');
  });
});

describe('buildConversationThreads', () => {
  const threads = buildConversationThreads(conversacion as GithubComment[]);
  it('un hilo por PR con Aikido, aproximado', () => {
    expect(threads).toHaveLength(1);
    expect(threads[0].prNumber).toBe(7);
    expect(threads[0].approximate).toBe(true);
  });
  it('excluye devs anteriores al primer comentario de Aikido', () => {
    expect(threads[0].comments.map((c) => c.id)).toEqual([21, 22, 23]);
    expect(threads[0].firstDevReplyAt).toBe('2025-03-01T11:00:00Z');
  });
});
