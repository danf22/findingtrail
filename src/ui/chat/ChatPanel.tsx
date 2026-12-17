import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { DASHBOARD_STARTERS, GUARDRAIL_ASSISTANT_BLOCKED_TEXT, MAX_CHAT_MESSAGE_CHARS, STARTER_QUESTIONS, type ChatEvent, type ChatMode, type ChatQuota, type DashboardDraft } from '@findingtrail/domain';
import { chatErrorMessage } from '../../data/chatClient';
import type { ChatApi, ChatConversation } from '../../data/types';
import { AlertIcon, CheckIcon, ClipboardIcon, ClockIcon, CloseIcon, CopyIcon, FolderIcon, HistoryIcon, InfoIcon, LayersIcon, PlugIcon, PlusIcon, RadarIcon, SendIcon, ShieldIcon, SparkIcon, StopIcon, TrashIcon, TrendIcon, WandIcon } from '../icons';
import { ChatMarkdown } from './ChatMarkdown';
import { DashboardPreview } from './DashboardPreview';
import { LINKEDIN_URL } from '../../config/contact';

/** Sent by the "Create a dashboard from this" chip under a data answer. */
export const DASHBOARD_FROM_ANSWER = 'Create a dashboard from your last answer, with widgets for the figures it showed.';
/** An answer with numbers that did not already propose a dashboard is worth offering as one. */
export const offersDashboard = (m: { role: string; content: string; dashboard?: unknown; blocked?: boolean; sample?: boolean }) =>
  m.role === 'assistant' && !m.blocked && !m.dashboard && /\d/.test(m.content) && (/^\s*\|.*\|\s*$/m.test(m.content) || /\*\*[^*]*\d[^*]*\*\*/.test(m.content));
/**
 * Where the top bar ends on screen, so the panel opens below it instead of covering the navigation.
 * The bar is sticky and can wrap or sit under the demo banner, so it is measured, not hard-coded.
 */
function useTopbarBottom(active: boolean): number {
  const [bottom, setBottom] = useState(0);
  useEffect(() => {
    if (!active) return;
    const bar = document.querySelector<HTMLElement>('.topbar');
    if (!bar) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setBottom(Math.max(0, Math.round(bar.getBoundingClientRect().bottom))));
    };
    measure();
    window.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    ro?.observe(bar);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
      ro?.disconnect();
    };
  }, [active]);
  return bottom;
}
interface UiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sample?: boolean;
  blocked?: boolean;
  streaming?: boolean;
  /** Tool steps announced while the answer streams, in order. */
  tools?: string[];
  stopped?: boolean;
  /** Dashboard proposed by the assistant in this answer; shown as a live preview. */
  dashboard?: DashboardDraft;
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
  propose_dashboard: 'Designing a dashboard',
};
const toolStatus = (name: string) => TOOL_STATUS[name] ?? 'Reading data';
/** Plain text of an answer for the screen-reader announcement. */
const plain = (md: string) => md.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim();
/** One icon per starter question, in the order of STARTER_QUESTIONS: risk, backlog, scanners, AutoFix, response times, repos, trend, summary, audit, help. */
const STARTER_ICONS: Array<(p: { size?: number }) => ReactElement> = [AlertIcon, LayersIcon, (p) => <RadarIcon {...p} size={16} />, WandIcon, ClockIcon, FolderIcon, TrendIcon, SparkIcon, ClipboardIcon, PlugIcon];
/** Icons of the dashboard builder starters, in the order of DASHBOARD_STARTERS: executive, critical, scanners, response, cost, backlog. */
const BUILDER_ICONS: Array<(p: { size?: number }) => ReactElement> = [SparkIcon, AlertIcon, (p) => <RadarIcon {...p} size={16} />, ClockIcon, TrendIcon, LayersIcon];
const COUNTER_FROM = Math.floor(MAX_CHAT_MESSAGE_CHARS * 0.8);
const MAX_INPUT_HEIGHT = 160;
function relativeTime(iso: string, now = Date.now()): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const min = Math.floor((now - t) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  if (min < 1440) return `${Math.floor(min / 60)}h ago`;
  if (min < 10080) return `${Math.floor(min / 1440)}d ago`;
  return new Date(t).toLocaleDateString('en-US');
}
const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';
const narrow = () => typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 720px)').matches;

let localCounter = 0;
const localId = () => `local-${++localCounter}`;

export { CONTACT_EMAIL, LINKEDIN_URL, trialHref } from '../../config/contact';

/** What the public demo shows instead of a working assistant: a blurred preview behind a trial offer. */
function LockedAssistant({ onSignIn }: { onSignIn?: () => void }) {
  return (
    <div className="chat-lock">
      <div className="chat-lock-preview" aria-hidden="true" inert>
        <div className="chat-usage"><span>3/30 today</span></div>
        <div className="chat-body">
          <ol className="chat-messages">
            <li className="chat-message chat-user"><div className="chat-bubble">Which repositories carry the most open risk?</div></li>
            <li className="chat-message chat-assistant">
              <div className="chat-bubble">
                <p><strong>payments-api</strong> carries the most open risk: 18 unresolved findings, including <strong>6 critical</strong>, and 4 remain open on merged pull requests.</p>
                <table className="chat-lock-table">
                  <tbody>
                    <tr><td>payments-api</td><td>18</td></tr>
                    <tr><td>web-portal</td><td>12</td></tr>
                    <tr><td>mobile-app</td><td>9</td></tr>
                    <tr><td>infra-terraform</td><td>7</td></tr>
                  </tbody>
                </table>
                <p>Start with the critical findings on merged pull requests.</p>
              </div>
            </li>
            <li className="chat-message chat-user"><div className="chat-bubble">Create a dashboard for response times</div></li>
          </ol>
        </div>
        <div className="chat-form"><div className="chat-composer"><span className="chat-lock-input">Ask about findings, tools or developers</span></div></div>
      </div>
      <div className="chat-lock-card" role="region" aria-labelledby="chat-lock-title">
        <span className="chat-lock-icon" aria-hidden="true">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="10" width="16" height="11" rx="2.5" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></svg>
        </span>
        <h3 id="chat-lock-title">The AI assistant is part of a guided trial</h3>
        <p>Ask questions about your findings in plain English, get answers with tables and links, and turn them into dashboards. It runs on Amazon Bedrock behind a guardrail, over your own data.</p>
        <ul>
          <li>Answers grounded in your scanners and repositories</li>
          <li>Dashboards drafted from a question</li>
          <li>Reads only what each user is allowed to see</li>
        </ul>
        <a className="btn-primary chat-lock-cta" href={LINKEDIN_URL} target="_blank" rel="noopener noreferrer">Request a trial</a>
        {onSignIn ? (
          <button type="button" className="chat-lock-secondary" onClick={onSignIn}>
            Already a customer? Sign in
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function ChatPanel({
  api,
  open,
  onClose,
  locked = false,
  onSignIn,
  mode = 'general',
}: {
  api: ChatApi;
  open: boolean;
  onClose: () => void;
  locked?: boolean;
  onSignIn?: () => void;
  /** `dashboards` on Metrics: the dashboard builder, with its own starters and a model that only builds dashboards. */
  mode?: ChatMode;
}) {
  const builder = mode === 'dashboards';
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
  const [copiedId, setCopiedId] = useState<string | null>(null);
  /** Latest proposed dashboard of this conversation; sent with the next message so the assistant can refine it. */
  const [draft, setDraft] = useState<DashboardDraft | null>(null);
  const [refining, setRefining] = useState(false);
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
  useEffect(() => {
    // Auto-grow the composer up to a cap, then scroll inside it.
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, MAX_INPUT_HEIGHT)}px`;
  }, [input, open, view]);
  useEffect(() => {
    if (!copiedId) return;
    const t = setTimeout(() => setCopiedId(null), 1800);
    return () => clearTimeout(t);
  }, [copiedId]);
  function copyAnswer(m: UiMessage) {
    const clip = navigator.clipboard;
    if (!clip?.writeText) return;
    void clip.writeText(m.content).then(() => setCopiedId(m.id), () => {});
  }

  // Switching between the assistant and the dashboard builder starts a fresh conversation.
  const lastMode = useRef(mode);
  useEffect(() => {
    if (lastMode.current === mode) return;
    lastMode.current = mode;
    abortRef.current?.abort();
    setBusy(false);
    setConversationId(undefined);
    setMessages([]);
    setDraft(null);
    setRefining(false);
    setFollowUps([]);
    setError(null);
    setStatus('');
    setView('chat');
  }, [mode]);
  function newChat() {
    if (busy) return;
    setConversationId(undefined);
    setMessages([]);
    setDraft(null);
    setRefining(false);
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
      setDraft(null);
      setRefining(false);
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
    setRefining(false);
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
          patch((m) => {
            const label = toolStatus(e.name);
            const tools = m.tools ?? [];
            return tools[tools.length - 1] === label ? m : { ...m, tools: [...tools, label] };
          });
          break;
        case 'delta':
          answer += e.text;
          patch((m) => ({ ...m, content: m.content + e.text }));
          break;
        case 'dashboard':
          setDraft(e.draft);
          patch((m) => ({ ...m, dashboard: e.draft }));
          setStatus('Dashboard preview ready');
          break;
        case 'followups':
          setFollowUps(e.items);
          break;
        case 'done':
          setUsage(e.quota);
          patch((m) => ({ ...m, streaming: false, tools: [] }));
          // The full answer is announced once, not per delta.
          setStatus(plain(answer) || 'Answer ready');
          break;
        case 'blocked':
          // The streamed text was only the guardrail's canned message: replace it with the friendly text.
          setUsage(e.quota);
          answer = '';
          patch((m) => ({ ...m, content: GUARDRAIL_ASSISTANT_BLOCKED_TEXT, streaming: false, tools: [], blocked: true }));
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
      await api.sendMessage({ ...(conversationId ? { conversationId } : {}), text, ...(draft ? { draft } : {}), ...(builder ? { mode } : {}) }, onEvent, controller.signal);
    } catch (e) {
      if (isAbort(e) || controller.signal.aborted) {
        patch((m) => ({ ...m, streaming: false, tools: [], stopped: true }));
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
  const exhausted = remaining !== null && remaining <= 0;
  const pct = usage && usage.limit > 0 ? Math.min(1, usage.used / usage.limit) : 0;
  const RING = 2 * Math.PI * 9;
  const lastAssistantId = [...messages].reverse().find((m) => m.role === 'assistant')?.id;
  const top = useTopbarBottom(open);
  const privacy = 'I only read the data you can see. I can propose dashboards, but only you can save them. Your questions and my answers are stored for 30 days; masked comment text is sent to the model only when I read a thread.';
  return (
    <aside
      className="chat-panel"
      style={top > 0 ? { top } : undefined}
      role="dialog"
      aria-label={builder ? 'Dashboard builder' : 'Assistant'}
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
        <span className="chat-avatar chat-avatar-lg" aria-hidden="true"><SparkIcon size={18} /></span>
        <div className="chat-title">
          <h2>{builder ? 'Dashboard builder' : 'Assistant'}</h2>
          <p className="chat-subtitle">{locked ? 'Available in a guided trial' : api.sample ? 'Sample mode · no model call' : 'Powered by Amazon Bedrock'}</p>
          <span className="chat-protected" title="Bedrock Guardrails check every question and answer">
            <ShieldIcon size={12} /> Protected
          </span>
        </div>
        <div className="chat-header-actions">
          {locked ? null : (
            <>
              <button type="button" className="chat-icon-btn" onClick={newChat} disabled={busy} aria-label="New chat" title="New chat"><PlusIcon /></button>
              <button type="button" className="chat-icon-btn" aria-pressed={view === 'history'} aria-label="History" title="History" onClick={() => setView(view === 'history' ? 'chat' : 'history')}><HistoryIcon /></button>
            </>
          )}
          <button type="button" className="chat-icon-btn" onClick={onClose} aria-label="Close assistant" title="Close"><CloseIcon /></button>
        </div>
      </header>
      {locked ? <LockedAssistant onSignIn={onSignIn} /> : (
      <>
      <div className="chat-usage" data-testid="chat-usage" data-exhausted={exhausted ? 'true' : undefined}>
        <svg className="chat-ring" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <circle className="chat-ring-track" cx="12" cy="12" r="9" />
          <circle className="chat-ring-value" cx="12" cy="12" r="9" strokeDasharray={RING} strokeDashoffset={RING * (1 - pct)} transform="rotate(-90 12 12)" />
        </svg>
        <span className="sr-only">
          {usage ? `${usage.used} of ${usage.limit} messages used today` : 'Messages used today: loading'}
          {exhausted ? ' (limit reached)' : ''}
        </span>
        <span aria-hidden="true">{usage ? `${usage.used}/${usage.limit} today` : 'Loading usage…'}</span>
        {exhausted ? <span className="chat-usage-flag" aria-hidden="true">Limit reached</span> : null}
      </div>
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">{status}</div>
      {view === 'history' ? (
        <div className="chat-body" aria-label="Conversation history" role="region">
          {conversations.length === 0 ? (
            <p className="panel-note">No conversations yet. They are kept for 30 days.</p>
          ) : (
            <ul className="chat-history">
              {conversations.map((c) => (
                <li key={c.id} className={c.id === conversationId ? 'is-current' : undefined}>
                  <button type="button" className="chat-history-open" onClick={() => void openConversation(c.id)} disabled={busy}>
                    <span className="chat-history-title">{c.title}</span>
                    <span className="chat-history-date" title={new Date(c.updatedAt).toLocaleString('en-US')}>{relativeTime(c.updatedAt)}</span>
                  </button>
                  {confirmDelete === c.id ? (
                    <span className="chat-confirm">
                      <button type="button" className="chat-danger" onClick={() => void removeConversation(c.id)}>Confirm delete</button>
                      <button type="button" onClick={() => setConfirmDelete(null)}>Cancel</button>
                    </span>
                  ) : (
                    <button type="button" className="chat-icon-btn" aria-label={`Delete conversation: ${c.title}`} title="Delete" onClick={() => setConfirmDelete(c.id)}><TrashIcon /></button>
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
              <h3>{builder ? 'Describe the dashboard you need' : 'Ask about your security findings'}</h3>
              {builder ? <p className="chat-builder-note">I build dashboards for Metrics from your data. You see a live preview and save it with one click.</p> : null}
              <p className="chat-privacy" title={privacy}>
                <InfoIcon size={13} />
                <span aria-hidden="true">Reads data · you save dashboards · stored 30 days</span>
                <span className="sr-only">{privacy}</span>
              </p>
              <ul className="chat-starters" aria-label="Starter questions">
                {(builder ? DASHBOARD_STARTERS : STARTER_QUESTIONS).map((q, i) => {
                  const Icon = (builder ? BUILDER_ICONS : STARTER_ICONS)[i % (builder ? BUILDER_ICONS : STARTER_ICONS).length]!;
                  return (
                    <li key={q}>
                      <button type="button" title={q} onClick={() => void send(q)} disabled={busy || exhausted}>
                        <span className="chat-starter-icon" aria-hidden="true"><Icon size={16} /></span>
                        <span className="chat-starter-text">{q}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : (
            <ol className="chat-messages" aria-label="Conversation">
              {messages.map((m) => (
                <li key={m.id} className={`chat-message chat-${m.role}`} aria-busy={m.streaming ? true : undefined}>
                  {m.role === 'assistant' ? <span className="chat-avatar" aria-hidden="true"><SparkIcon size={14} /></span> : null}
                  <div className="chat-bubble">
                    <span className="sr-only">{m.role === 'user' ? 'You' : 'Assistant'}</span>
                    {m.role === 'assistant' && m.sample ? <span className="chat-badge">Sample answer (no model call)</span> : null}
                    {m.role === 'user' ? (
                      <p className="chat-text">{m.content}</p>
                    ) : m.blocked ? (
                      <div className="chat-blocked">
                        <ShieldIcon size={20} />
                        <div>
                          <strong>Blocked by guardrail</strong>
                          <p>{m.content}</p>
                        </div>
                      </div>
                    ) : m.content ? (
                      <ChatMarkdown onNavigate={() => narrow() && onClose()}>{m.content}</ChatMarkdown>
                    ) : null}
                    {m.streaming && m.tools && m.tools.length > 0 ? (
                      <ul className="chat-steps" aria-label="Assistant steps">
                        {m.tools.map((t, i) => {
                          const active = i === m.tools!.length - 1;
                          return (
                            <li key={`${t}-${i}`} className={active ? 'chat-step is-active' : 'chat-step'}>
                              {active ? <span className="chat-step-spin" aria-hidden="true" /> : <CheckIcon size={12} />}
                              {t}…
                            </li>
                          );
                        })}
                      </ul>
                    ) : null}
                    {m.streaming && !m.content ? (
                      <span className="chat-typing" aria-hidden="true"><i /><i /><i /></span>
                    ) : null}
                    {m.dashboard ? (
                      <DashboardPreview
                        draft={m.dashboard}
                        onRefine={() => {
                          setDraft(m.dashboard!);
                          setRefining(true);
                          inputRef.current?.focus();
                        }}
                      />
                    ) : null}
                    {m.stopped ? <span className="panel-note"> (stopped)</span> : null}
                    {m.role === 'assistant' && m.content && !m.blocked && !m.streaming ? (
                      <div className="chat-actions">
                        <button type="button" className="chat-icon-btn chat-copy" onClick={() => copyAnswer(m)} aria-label={copiedId === m.id ? 'Copied' : 'Copy answer'} title="Copy answer">
                          {copiedId === m.id ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
                        </button>
                      </div>
                    ) : null}
                    {m.id === lastAssistantId && !busy && (followUps.length > 0 || offersDashboard(m)) ? (
                      <ul className="chat-followups" aria-label="Suggested follow-up questions">
                        {offersDashboard(m) && !followUps.some((q) => /dashboard/i.test(q)) ? (
                          <li>
                            <button type="button" className="chat-followup-dashboard" onClick={() => void send(DASHBOARD_FROM_ANSWER)} disabled={exhausted}>
                              Create a dashboard from this
                            </button>
                          </li>
                        ) : null}
                        {followUps.map((q) => (
                          <li key={q}>
                            <button type="button" onClick={() => void send(q)} disabled={exhausted}>{q}</button>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                </li>
              ))}
            </ol>
          )}
          {error ? (
            <div className={`chat-callout${/limit/i.test(error.message) ? ' chat-callout-quota' : ''}`} role="alert">
              <AlertIcon size={16} />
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
        <div className="chat-composer" data-disabled={exhausted ? 'true' : undefined}>
          <label htmlFor="chat-input" className="sr-only">Ask the assistant</label>
          <textarea
            id="chat-input"
            ref={inputRef}
            value={input}
            rows={1}
            maxLength={MAX_CHAT_MESSAGE_CHARS}
            disabled={exhausted}
            placeholder={exhausted ? "Daily limit reached. It resets at 00:00 UTC." : refining ? 'Describe what to change, e.g. "add Wiz trend"' : builder ? 'Describe a dashboard, e.g. "critical by repo"' : 'Ask about findings, tools or developers'}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onInputKeyDown}
          />
          {input.length >= COUNTER_FROM ? (
            <span className="chat-counter" aria-hidden="true">{input.length}/{MAX_CHAT_MESSAGE_CHARS}</span>
          ) : null}
          {busy ? (
            <button type="button" className="chat-send chat-stop" aria-label="Stop" title="Stop" onClick={() => abortRef.current?.abort()}><StopIcon size={16} /></button>
          ) : (
            <button type="submit" className="chat-send" aria-label="Send" title="Send (Enter)" disabled={!input.trim() || exhausted}><SendIcon size={16} /></button>
          )}
        </div>
        <p className="chat-hint" aria-hidden="true">Enter to send · Shift+Enter for a new line</p>
      </form>
      </>
      )}
    </aside>
  );
}
