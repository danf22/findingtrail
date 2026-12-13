import { maskSecrets, parseGuardrailStats, type GuardrailStats } from '@findingtrail/domain';
import type { Db } from '../db';
import { ok, updateEncoded, upsertBatches } from '../sync/db';
import type { HistoryMessage } from './turn';
import { MAX_HISTORY_MESSAGES } from './turn';

export type Reservation =
  | { allowed: true; used: number; limit: number; conversationId: string; messageId: string }
  | { allowed: false; reason: 'quota_exceeded' | 'capacity_exceeded' | 'not_found'; used: number; limit: number };

export interface SaveAssistant {
  conversationId: string;
  userId: string;
  content: string;
  modelId: string;
  inputTokens: number;
  outputTokens: number;
  toolCalls: number;
  /** First question of a new conversation, used as its title. */
  title?: string;
  /** Interventions of the turn: counts and policy names only. Null (or absent) when there was none. */
  guardrail?: GuardrailStats | null;
}

/** Everything the chat handler needs from the database. Writes use `service_role`; `userId` always comes from the verified token. */
export interface ChatStore {
  reserve(userId: string, conversationId: string | null, text: string): Promise<Reservation>;
  /** Removes a reserved question and gives the user and global quota back. Only for a turn that billed no model tokens. */
  release(userId: string, messageId: string): Promise<void>;
  saveAssistant(input: SaveAssistant): Promise<string>;
  /** Last messages of the user's own conversation, oldest first. Empty for a conversation that is not theirs or has expired. */
  loadHistory(userId: string, conversationId: string): Promise<HistoryMessage[]>;
}

export const TITLE_CHARS = 60;
export const titleFrom = (question: string): string => maskSecrets(question).replace(/\s+/g, ' ').trim().slice(0, TITLE_CHARS);

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function createChatStore(db: Db, now: () => number = Date.now): ChatStore {
  return {
    async reserve(userId, conversationId, text) {
      // The question travels base64-encoded: the managed firewall blocks bodies that quote attacks (see db.ts).
      const r = await db.rpc('chat_reserve_message_b64', {
        p_user_id: userId,
        p_conversation_id: conversationId,
        p_content_b64: Buffer.from(text, 'utf8').toString('base64'),
      });
      if (r.error || !r.data || typeof r.data !== 'object') throw new Error('db_error');
      const d = r.data as Record<string, unknown>;
      if (d.allowed === true && typeof d.conversation_id === 'string' && typeof d.message_id === 'string') {
        return { allowed: true, used: num(d.used), limit: num(d.limit), conversationId: d.conversation_id, messageId: d.message_id };
      }
      const reason = d.reason === 'not_found' ? 'not_found' : d.reason === 'capacity_exceeded' ? 'capacity_exceeded' : 'quota_exceeded';
      return { allowed: false, reason, used: num(d.used), limit: num(d.limit) };
    },
    async release(userId, messageId) {
      const r = await db.rpc('chat_release_message', { p_user_id: userId, p_message_id: messageId });
      if (r.error) throw new Error('db_error');
    },
    async saveAssistant(i) {
      const id = crypto.randomUUID();
      await upsertBatches(db, 'chat_messages', [{
          id,
          conversation_id: i.conversationId,
          user_id: i.userId,
          role: 'assistant',
          content: i.content,
          model_id: i.modelId,
          input_tokens: i.inputTokens,
          output_tokens: i.outputTokens,
          tool_calls: i.toolCalls,
          guardrail: i.guardrail ?? null,
        }], 'id');
      const patch: Record<string, unknown> = { updated_at: new Date(now()).toISOString() };
      if (i.title) patch.title = i.title;
      await updateEncoded(db, 'chat_conversations', i.conversationId, patch);
      return id;
    },
    async loadHistory(userId, conversationId) {
      const rows =
        (await ok(
          db
            .from('chat_messages')
            .select('*')
            .eq('conversation_id', conversationId)
            .eq('user_id', userId)
            .order('created_at', { ascending: false })
            .range(0, MAX_HISTORY_MESSAGES - 1),
        )) ?? [];
      const live = rows.filter((r) => typeof r.expires_at !== 'string' || Date.parse(r.expires_at) > now()).reverse();
      // A blocked turn is never replayed: drop the blocked assistant message and the question right before it,
      // so a question the guardrail refused does not reach the model again without the guard.
      const out: HistoryMessage[] = [];
      for (const r of live) {
        const role = r.role === 'assistant' ? ('assistant' as const) : ('user' as const);
        const g = role === 'assistant' ? parseGuardrailStats(r.guardrail) : null;
        if (g && g.blockedInput + g.blockedOutput > 0) {
          if (out.at(-1)?.role === 'user') out.pop();
          continue;
        }
        out.push({ role, text: String(r.content ?? '') });
      }
      return out;
    },
  };
}
