import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { GUARDRAIL_ASSISTANT_BLOCKED_TEXT, MAX_CHAT_MESSAGE_CHARS, STARTER_QUESTIONS, type ChatEvent, type ChatQuota } from '@findingtrail/domain';
import { chatErrorMessage } from '../../data/chatClient';
import type { ChatApi, ChatConversation } from '../../data/types';
import { ChatMarkdown } from './ChatMarkdown';

interface UiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sample?: boolean;
  blocked?: boolean;
  streaming?: boolean;
  stopped?: boolean;
}
interface ChatError {
  message: string;
  /** Question to send again; absent when retrying cannot help. */
  retryText?: string;
}

const TOOL_STATUS: Record<string, string> = {
  get_metrics_summary: 'Reading metrics',
  search_threads: 'Searching threads',
  get_thread: 'Reading a thread',
  get_tool_aggregates: 'Comparing scanner tools',
  get_developer_tracking: 'Reading developer tracking',
  get_latest_insights: 'Reading the latest insights',
  get_app_help: 'Looking up app help',
  make_app_link: 'Preparing a link',
};
const toolStatus = (name: string) => TOOL_STATUS[name] ?? 'Reading data';
/** Plain text of an answer for the screen-reader announcement. */
const plain = (md: string) => md.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim();
const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';
const narrow = () => typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 720px)').matches;

let localCounter = 0;
const localId = () => `local-${++localCounter}`;

export function ChatPanel({ api, open, onClose }: { api: ChatApi; open: boolean; onClose: () => void }) {
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [conversationId, setConversationId] = useState<string | undefined>(undefined);
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [view, setView] = useState<'chat' | 'history'>('chat');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [usage, setUsage] = useState<ChatQuota | null>(null);
  const [followUps, setFollowUps] = useState<string[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<ChatError | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const refreshUsage = () => void api.getUsage().then(setUsage, () => {});
  const refreshConversations = () => void api.listConversations().then(setConversations, () => {});

  useEffect(() => {
    if (!open) return;
    refreshUsage();
    refreshConversations();
    inputRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    if (open && view === 'chat') inputRef.current?.focus();
  }, [open, view]);
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [messages]);
  useEffect(() => () => abortRef.current?.abort(), []);

  function newChat() {
    if (busy) return;
    setConversationId(undefined);
    setMessages([]);
    setFollowUps([]);
    setError(null);
    setStatus('');
    setView('chat');
  }

  async function openConversation(id: string) {
    if (busy) return;
    try {
      const list = await api.getMessages(id);
      setConversationId(id);
      setMessages(list.map((m) => ({ id: m.id, role: m.role, content: m.content, ...(m.sample ? { sample: true } : {}), ...(m.blocked ? { blocked: true } : {}) })));
      setFollowUps([]);
      setError(null);
      setStatus('');
      setView('chat');
    } catch {
      setError({ message: 'Could not open the conversation.' });
      setView('chat');
    }
  }

  async function removeConversation(id: string) {
    setConfirmDelete(null);
    try {
      await api.deleteConversation(id);
      setConversations((c) => c.filter((x) => x.id !== id));
      if (id === conversationId) newChat();
    } catch (e) {
      setError({ message: e instanceof Error ? e.message : 'Could not delete the conversation.' });
      setView('chat');
    }
  }

  async function send(raw: string) {
    const text = raw.trim();
    if (!text || busy || text.length > MAX_CHAT_MESSAGE_CHARS) return;
    const assistantId = localId();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setError(null);
    setFollowUps([]);
    setInput('');
    setView('chat');
    setStatus('Assistant is thinking');
    setMessages((m) => [
      ...m,
      { id: localId(), role: 'user', content: text },
      { id: assistantId, role: 'assistant', content: '', streaming: true, ...(api.sample ? { sample: true } : {}) },
    ]);
    const patch = (fn: (m: UiMessage) => UiMessage) => setMessages((all) => all.map((m) => (m.id === assistantId ? fn(m) : m)));
    let answer = '';
    const onEvent = (e: ChatEvent) => {
      switch (e.type) {
        case 'meta':
          setConversationId(e.conversationId);
          setUsage(e.quota);
          break;
        case 'tool':
          setStatus(toolStatus(e.name));
          break;
        case 'delta':
          answer += e.text;
          patch((m) => ({ ...m, content: m.content + e.text }));
          break;
        case 'followups':
          setFollowUps(e.items);
          break;
        case 'done':
          setUsage(e.quota);
          patch((m) => ({ ...m, streaming: false }));
          // The full answer is announced once, not per delta.
          setStatus(plain(answer) || 'Answer ready');
          break;
        case 'blocked':
          // The streamed text was only the guardrail's canned message: replace it with the friendly text.
          setUsage(e.quota);
          answer = '';
          patch((m) => ({ ...m, content: GUARDRAIL_ASSISTANT_BLOCKED_TEXT, streaming: false, blocked: true }));
          setFollowUps([]);
          setStatus('Blocked by guardrail');
          break;
        case 'error':
          // The question was not stored on the server: drop the partial answer and offer to ask again.
          setMessages((all) => all.filter((m) => m.id !== assistantId).slice(0, -1));
          setFollowUps([]);
          setError({ message: chatErrorMessage(e.code), retryText: text });
          setStatus('The assistant could not answer');
          break;
      }
    };
    try {
      await api.sendMessage({ ...(conversationId ? { conversationId } : {}), text }, onEvent, controller.signal);
    } catch (e) {
      if (isAbort(e) || controller.signal.aborted) {
        patch((m) => ({ ...m, streaming: false, stopped: true }));
        setStatus('Stopped');
      } else {
        setMessages((all) => all.filter((m) => m.id !== assistantId).slice(0, -1));
        setError({ message: e instanceof Error ? e.message : 'The assistant could not answer. Try again.', retryText: text });
        setStatus('The assistant could not answer');
      }
    } finally {
      abortRef.current = null;
      setBusy(false);
      refreshUsage();
      refreshConversations();
    }
  }

  function onInputKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send(input);
    }
  }

  const empty = messages.length === 0;
  const remaining = usage ? usage.limit - usage.used : null;
  return (
    <aside
      className="chat-panel"
      role="dialog"
      aria-label="Assistant"
      aria-modal="false"
      hidden={!open}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <header className="chat-header">
        <h2>Assistant</h2>
        <div className="chat-header-actions">
          <button type="button" onClick={newChat} disabled={busy}>New chat</button>
          <button type="button" aria-pressed={view === 'history'} onClick={() => setView(view === 'history' ? 'chat' : 'history')}>History</button>
          <button type="button" onClick={onClose} aria-label="Close assistant">Close</button>
        </div>
      </header>
      <p className="chat-usage" data-testid="chat-usage">
        {usage ? `${usage.used} of ${usage.limit} messages used today` : 'Messages used today: loading'}
        {remaining !== null && remaining <= 0 ? ' (limit reached)' : ''}
      </p>
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">{status}</div>

      {view === 'history' ? (
        <div className="chat-body" aria-label="Conversation history" role="region">
          {conversations.length === 0 ? (
            <p className="panel-note">No conversations yet. They are kept for 30 days.</p>
          ) : (
            <ul className="chat-history">
              {conversations.map((c) => (
                <li key={c.id}>
                  <button type="button" className="chat-history-open" onClick={() => void openConversation(c.id)} disabled={busy}>
                    <span className="chat-history-title">{c.title}</span>
                    <span className="chat-history-date">{new Date(c.updatedAt).toLocaleString()}</span>
                  </button>
                  {confirmDelete === c.id ? (
                    <span className="chat-confirm">
                      <button type="button" className="chat-danger" onClick={() => void removeConversation(c.id)}>Confirm delete</button>
                      <button type="button" onClick={() => setConfirmDelete(null)}>Cancel</button>
                    </span>
                  ) : (
                    <button type="button" aria-label={`Delete conversation: ${c.title}`} onClick={() => setConfirmDelete(c.id)}>Delete</button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="chat-body">
          {empty ? (
            <div className="chat-empty">
              <h3>Ask about your security findings</h3>
              <p className="panel-note">
                I read the same data you can see and never change anything. Your questions and my answers are stored for 30 days; masked comment text is sent to the model only when I read a thread.
              </p>
              <ul className="chat-starters" aria-label="Starter questions">
                {STARTER_QUESTIONS.map((q) => (
                  <li key={q}>
                    <button type="button" onClick={() => void send(q)} disabled={busy}>{q}</button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <ol className="chat-messages" aria-label="Conversation">
              {messages.map((m) => (
                <li key={m.id} className={`chat-message chat-${m.role}`} aria-busy={m.streaming ? true : undefined}>
                  <span className="chat-author">{m.role === 'user' ? 'You' : 'Assistant'}</span>
                  {m.role === 'assistant' && m.sample ? <span className="chat-badge">Sample answer (no model call)</span> : null}
                  {m.role === 'assistant' && m.blocked ? <span className="chat-badge chat-badge-blocked">Blocked by guardrail</span> : null}
                  {m.role === 'user' ? (
                    <p className="chat-text">{m.content}</p>
                  ) : m.content ? (
                    <ChatMarkdown onNavigate={() => narrow() && onClose()}>{m.content}</ChatMarkdown>
                  ) : (
                    <p className="chat-text panel-note">{m.streaming ? `${status || 'Assistant is thinking'}…` : ''}</p>
                  )}
                  {m.stopped ? <span className="panel-note"> (stopped)</span> : null}
                </li>
              ))}
            </ol>
          )}
          {!busy && followUps.length > 0 ? (
            <ul className="chat-followups" aria-label="Suggested follow-up questions">
              {followUps.map((q) => (
                <li key={q}>
                  <button type="button" onClick={() => void send(q)}>{q}</button>
                </li>
              ))}
            </ul>
          ) : null}
          {error ? (
            <div className="chat-error" role="alert">
              <span>{error.message}</span>
              {error.retryText ? (
                <button type="button" onClick={() => void send(error.retryText!)} disabled={busy}>Retry</button>
              ) : null}
            </div>
          ) : null}
          <div ref={endRef} />
        </div>
      )}

      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        <label htmlFor="chat-input" className="sr-only">Ask the assistant</label>
        <textarea
          id="chat-input"
          ref={inputRef}
          value={input}
          rows={2}
          maxLength={MAX_CHAT_MESSAGE_CHARS}
          placeholder="Ask about findings, tools or developers"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onInputKeyDown}
        />
        <div className="chat-form-row">
          <span className="chat-counter" aria-hidden="true">{input.length}/{MAX_CHAT_MESSAGE_CHARS}</span>
          {busy ? (
            <button type="button" onClick={() => abortRef.current?.abort()}>Stop</button>
          ) : (
            <button type="submit" className="btn-primary" disabled={!input.trim()}>Send</button>
          )}
        </div>
      </form>
    </aside>
  );
}
