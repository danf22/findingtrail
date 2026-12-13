import { parseDashboardDraft, parseGuardrailStats, type ChatErrorCode, type ChatEvent, type ChatQuota } from '@findingtrail/domain';
import { isExpiredSessionError, notifySessionExpired } from './sessionExpired';
import type { BackendClientLike, SyncEndpoint } from './postgrestSource';
import type { ChatApi, ChatConversation, ChatMessage } from './types';

type Rec = Record<string, unknown>;

const LOAD_ERROR = 'Could not load the assistant data.';
const SEND_ERROR = 'The assistant could not answer. Try again.';
const INTERRUPTED = 'The answer was interrupted. Try again.';
export const CHAT_UNAVAILABLE = 'The assistant is not available in this deployment.';

/** Messages for the terminal `error` event of the stream. Never includes server text. */
const STREAM_ERRORS: Record<ChatErrorCode, string> = {
  model_access_denied: 'The assistant model is not enabled for this account. Ask an admin to check the model in Admin.',
  throttled: 'The assistant is busy. Try again in a moment.',
  model_error: SEND_ERROR,
  invalid_tool_use: 'The assistant could not read the data for that question. Try rephrasing it.',
  turn_limit: 'That question needed too many steps. Try a narrower question.',
  internal_error: SEND_ERROR,
};
export function chatErrorMessage(code: string): string {
  return STREAM_ERRORS[code as ChatErrorCode] ?? SEND_ERROR;
}
export const capacityMessage = 'The assistant reached its daily limit for all users. It resets at 00:00 UTC.';
export const quotaMessage = (limit: number) =>
  `You reached today's limit of ${limit} messages. It resets at 00:00 UTC.`;

const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d);
const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const quota = (v: unknown): ChatQuota => ({ used: num(isRec(v) ? v.used : 0), limit: num(isRec(v) ? v.limit : 0) });

/** Validates one NDJSON line; anything unexpected is dropped. */
export function parseChatEvent(line: string): ChatEvent | null {
  let v: unknown;
  try {
    v = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isRec(v)) return null;
  switch (v.type) {
    case 'meta':
      return typeof v.conversationId === 'string' ? { type: 'meta', conversationId: v.conversationId, quota: quota(v.quota) } : null;
    case 'tool':
      return { type: 'tool', name: str(v.name, 'unknown') };
    case 'delta':
      return typeof v.text === 'string' ? { type: 'delta', text: v.text } : null;
    case 'dashboard': {
      const d = parseDashboardDraft(v.draft);
      return d.ok ? { type: 'dashboard', draft: d.draft } : null;
    }
    case 'followups':
      return { type: 'followups', items: Array.isArray(v.items) ? v.items.filter((x): x is string => typeof x === 'string').slice(0, 3) : [] };
    case 'done': {
      const u = isRec(v.usage) ? v.usage : {};
      return {
        type: 'done',
        messageId: str(v.messageId),
        usage: { inputTokens: num(u.inputTokens), outputTokens: num(u.outputTokens), toolCalls: num(u.toolCalls) },
        quota: quota(v.quota),
      };
    }
    case 'blocked':
      return typeof v.messageId === 'string' && (v.direction === 'input' || v.direction === 'output')
        ? { type: 'blocked', messageId: v.messageId, direction: v.direction, quota: quota(v.quota) }
        : null;
    case 'error':
      return { type: 'error', code: str(v.code, 'internal_error') as ChatErrorCode };
    default:
      return null;
  }
}

/** Reads NDJSON from the body stream, or from the whole text when the browser has no streaming body. */
async function readEvents(res: Response, onEvent: (e: ChatEvent) => void): Promise<boolean> {
  let terminal = false;
  const handle = (line: string) => {
    const e = line.trim() ? parseChatEvent(line) : null;
    if (!e) return;
    if (e.type === 'done' || e.type === 'error' || e.type === 'blocked') terminal = true;
    onEvent(e);
  };
  const reader = res.body?.getReader();
  if (!reader) {
    (await res.text()).split('\n').forEach(handle);
    return terminal;
  }
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let i = buffer.indexOf('\n');
    while (i >= 0) {
      handle(buffer.slice(0, i));
      buffer = buffer.slice(i + 1);
      i = buffer.indexOf('\n');
    }
  }
  buffer += decoder.decode();
  handle(buffer);
  return terminal;
}

function mapConversation(r: Rec): ChatConversation {
  return { id: str(r.id), title: str(r.title) || 'New chat', createdAt: str(r.created_at), updatedAt: str(r.updated_at) };
}
function mapMessage(r: Rec): ChatMessage {
  const g = parseGuardrailStats(typeof r.guardrail === 'string' ? safeParse(r.guardrail) : r.guardrail);
  return {
    id: str(r.id),
    role: r.role === 'assistant' ? 'assistant' : 'user',
    content: str(r.content),
    createdAt: str(r.created_at),
    ...(g && g.blockedInput + g.blockedOutput > 0 ? { blocked: true } : {}),
  };
}
function failed(error: unknown): never {
  if (isExpiredSessionError(error)) notifySessionExpired();
  throw new Error(LOAD_ERROR);
}

/** Chat over the backend: history and usage via PostgREST (RLS), questions via the streaming chat Lambda. */
export function createChatApi(client: BackendClientLike, sync: SyncEndpoint): ChatApi {
  const base = (sync.chatUrl ?? '').replace(/\/$/, '');
  return {
    sample: false,
    async listConversations() {
      const { data, error } = await client.from('chat_conversations').select('*').order('updated_at', { ascending: false }).range(0, 49);
      if (error || !data) failed(error);
      return data.map(mapConversation);
    },
    async getMessages(conversationId) {
      const { data, error } = await client
        .from('chat_messages')
        .select('*')
        .eq('conversation_id', conversationId)
        .order('created_at')
        .range(0, 199);
      if (error || !data) failed(error);
      return data.map(mapMessage);
    },
    async deleteConversation(id) {
      const { error } = await client.from('chat_conversations').delete().eq('id', id);
      if (isExpiredSessionError(error)) notifySessionExpired();
      if (error) throw new Error('Could not delete the conversation.');
    },
    async getUsage() {
      const { data, error } = await client.rpc('chat_usage');
      if (error || data === null || data === undefined) failed(error);
      const v = Array.isArray(data) ? data[0] : data;
      return quota(typeof v === 'string' ? safeParse(v) : v);
    },
    async sendMessage(input, onEvent, signal) {
      if (!base) throw new Error(CHAT_UNAVAILABLE);
      const token = await sync.getToken();
      if (!token) {
        notifySessionExpired();
        throw new Error(SEND_ERROR);
      }
      let res: Response;
      try {
        res = await fetch(`${base}/chat/message`, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ message: input.text, ...(input.conversationId ? { conversationId: input.conversationId } : {}), ...(input.draft ? { draft: input.draft } : {}), ...(input.mode && input.mode !== 'general' ? { mode: input.mode } : {}) }),
          signal,
        });
      } catch (e) {
        if (signal?.aborted) throw e;
        throw new Error(SEND_ERROR);
      }
      if (res.status === 429) {
        // Only the numeric limit is read from the body.
        const body = await res.json().catch(() => null);
        if (isRec(body) && body.error === 'capacity_exceeded') throw new Error(capacityMessage);
        throw new Error(quotaMessage(num(isRec(body) ? body.limit : 0, 30)));
      }
      // As with the admin Lambda calls, a 401 here must not end the app session on its own.
      if (res.status === 401) throw new Error('The assistant could not verify your session. Reload the page and try again.');
      if (res.status === 503) throw new Error(CHAT_UNAVAILABLE);
      if (res.status === 403) throw new Error('Your account cannot use the assistant yet. Verify your email, then sign in again.');
      if (res.status === 404) throw new Error('That conversation is no longer available. Start a new chat.');
      if (!res.ok) throw new Error(SEND_ERROR);
      try {
        const terminal = await readEvents(res, onEvent);
        if (!terminal) throw new Error(INTERRUPTED);
      } catch (e) {
        if (signal?.aborted) throw e;
        throw e instanceof Error && e.message === INTERRUPTED ? e : new Error(INTERRUPTED);
      }
    },
  };
}

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}
