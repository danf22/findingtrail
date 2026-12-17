// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../test/setup';
import { DASHBOARD_STARTERS, GUARDRAIL_ASSISTANT_BLOCKED_TEXT, STARTER_QUESTIONS, parseDashboardDraft, type ChatEvent } from '@findingtrail/domain';
import { createDemoSource } from '../../data/demoSource';
import { DataProvider } from '../../data/DataProvider';
import type { ChatApi, ChatConversation, ChatMessage, DashboardsApi, DataSource } from '../../data/types';
import { AppShell } from '../AppShell';
import { demoRows, renderApp, sourceFromRows } from '../testUtils';
import { DASHBOARD_FROM_ANSWER, offersDashboard } from './ChatPanel';

afterEach(() => {
  cleanup();
  window.location.hash = '#/';
});

type Script = (onEvent: (e: ChatEvent) => void, signal?: AbortSignal) => Promise<void>;
function fakeChat(script: Script = async () => {}, over: Partial<ChatApi> = {}) {
  const convs: ChatConversation[] = [{ id: 'c1', title: 'Earlier question', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }];
  const stored: ChatMessage[] = [
    { id: 'm1', role: 'user', content: 'Earlier question', createdAt: '2026-01-01T00:00:00Z' },
    { id: 'm2', role: 'assistant', content: 'Earlier answer', createdAt: '2026-01-01T00:00:01Z' },
  ];
  const sendMessage = vi.fn(async (_input: unknown, onEvent: (e: ChatEvent) => void, signal?: AbortSignal) => script(onEvent, signal));
  const api: ChatApi = {
    sample: false,
    listConversations: vi.fn(async () => convs.map((c) => ({ ...c }))),
    getMessages: vi.fn(async () => stored.map((m) => ({ ...m }))),
    deleteConversation: vi.fn(async (id: string) => {
      const i = convs.findIndex((c) => c.id === id);
      if (i >= 0) convs.splice(i, 1);
    }),
    getUsage: vi.fn(async () => ({ used: 12 + sendMessage.mock.calls.length, limit: 30 })),
    sendMessage: sendMessage as ChatApi['sendMessage'],
    ...over,
  };
  return { api, sendMessage };
}
const quota = { used: 13, limit: 30 };
const answer = (...parts: string[]): Script => async (on) => {
  on({ type: 'meta', conversationId: 'c9', quota });
  on({ type: 'tool', name: 'get_metrics_summary' });
  for (const text of parts) on({ type: 'delta', text });
  on({ type: 'followups', items: ['Show the backlog'] });
  on({ type: 'done', messageId: 'm9', usage: { inputTokens: 1, outputTokens: 1, toolCalls: 1 }, quota });
};
function shell(api: ChatApi | undefined, role: 'admin' | 'viewer' = 'viewer') {
  const source: DataSource = sourceFromRows(demoRows, api ? { chat: api } : {});
  return (
    <DataProvider source={source}>
      <AppShell active="list" role={role}>
        <p>page</p>
      </AppShell>
    </DataProvider>
  );
}
const launcher = () => screen.getByRole('button', { name: 'Assistant' });
async function openPanel() {
  await userEvent.click(launcher());
  return screen.findByRole('dialog', { name: 'Assistant' });
}

/** A wide screen for the dashboard builder, which opens by itself only on wide ones. */
const wide = () => {
  const real = window.matchMedia;
  window.matchMedia = ((q: string) => ({ ...real(q), matches: q.includes('min-width') })) as typeof window.matchMedia;
  return () => (window.matchMedia = real);
};
describe('assistant panel: access and focus', () => {
  it.each(['viewer', 'admin'] as const)('opens for the %s role, focuses the input and shows usage', async (role) => {
    render(shell(fakeChat().api, role));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(launcher()).toHaveAttribute('aria-expanded', 'false');
    const dialog = await openPanel();
    expect(launcher()).toHaveAttribute('aria-expanded', 'true');
    expect(within(dialog).getByLabelText('Ask the assistant')).toHaveFocus();
    expect(await within(dialog).findByText('12 of 30 messages used today')).toBeInTheDocument();
    expect(within(dialog).getAllByRole('button', { name: /\?$|\.$/ }).length).toBeGreaterThanOrEqual(STARTER_QUESTIONS.length);
  });
  it('renders the full Bedrock subtitle and keeps the Protected badge named (layout is CSS-only, checked visually)', async () => {
    render(shell(fakeChat().api));
    const dialog = await openPanel();
    expect(within(dialog).getByText('Powered by Amazon Bedrock')).toBeInTheDocument();
    const badge = within(dialog).getByText('Protected');
    expect(badge.closest('.chat-protected')).toHaveAttribute('title', 'Bedrock Guardrails check every question and answer');
  });
  it('closes with Escape and returns focus to the launcher', async () => {
    render(shell(fakeChat().api));
    await openPanel();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(launcher()).toHaveFocus();
    expect(launcher()).toHaveAttribute('aria-expanded', 'false');
  });
  it('opens by itself right after sign-in, only once', async () => {
    const source: DataSource = sourceFromRows(demoRows, { chat: fakeChat().api });
    const { rerender } = render(
      <DataProvider source={source}>
        <AppShell active="list" role="viewer" openAssistant><p>page</p></AppShell>
      </DataProvider>,
    );
    const dialog = await screen.findByRole('dialog', { name: 'Assistant' });
    expect(launcher()).toHaveAttribute('aria-expanded', 'true');
    expect(within(dialog).getByLabelText('Ask the assistant')).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    rerender(
      <DataProvider source={source}>
        <AppShell active="metrics" role="viewer" openAssistant><p>page</p></AppShell>
      </DataProvider>,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('has no launcher when chat is unavailable', () => {
    render(shell(undefined));
    expect(screen.queryByRole('button', { name: 'Assistant' })).toBeNull();
  });
  it('opens from every route in the full app', async () => {
    for (const hash of ['#/', '#/insights', '#/developers', '#/admin']) {
      const { unmount } = renderApp(createDemoSource(), hash);
      await userEvent.click(await screen.findByRole('button', { name: 'Assistant' }));
      expect(await screen.findByRole('dialog', { name: 'Assistant' })).toBeInTheDocument();
      unmount();
    }
  });
  it('on Metrics opens by itself as the dashboard builder, with dashboard starters, and sends the mode', async () => {
    window.sessionStorage.removeItem('findingtrail-dashboard-builder-closed');
    const restore = wide();
    const source = createDemoSource();
    const send = vi.spyOn(source.chat!, 'sendMessage');
    const { unmount } = renderApp(source, '#/metrics');
    const dialog = await screen.findByRole('dialog', { name: 'Dashboard builder' });
    const starters = within(dialog).getByRole('list', { name: 'Starter questions' });
    for (const q of DASHBOARD_STARTERS) expect(within(starters).getByRole('button', { name: q })).toBeInTheDocument();
    expect(within(starters).queryByRole('button', { name: STARTER_QUESTIONS[0] })).not.toBeInTheDocument();
    await userEvent.click(within(starters).getByRole('button', { name: DASHBOARD_STARTERS[1] }));
    expect(send.mock.calls[0]![0]).toMatchObject({ text: DASHBOARD_STARTERS[1], mode: 'dashboards' });
    expect(await within(dialog).findByRole('button', { name: 'Save to Metrics' })).toBeInTheDocument();
    unmount();
    restore();
  });
  it('closing the dashboard builder keeps it closed for the session; elsewhere it is the general assistant', async () => {
    window.sessionStorage.removeItem('findingtrail-dashboard-builder-closed');
    const restore = wide();
    const first = renderApp(createDemoSource(), '#/metrics');
    const dialog = await screen.findByRole('dialog', { name: 'Dashboard builder' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close assistant' }));
    first.unmount();
    const second = renderApp(createDemoSource(), '#/metrics');
    expect(await screen.findByRole('button', { name: 'Dashboard builder' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Dashboard builder' })).not.toBeInTheDocument();
    second.unmount();
    window.sessionStorage.removeItem('findingtrail-dashboard-builder-closed');
    restore();
  });
});

describe('assistant panel: conversation', () => {
  it('sends a starter question, streams the answer and announces it once at the end', async () => {
    const { api, sendMessage } = fakeChat(answer('There are ', '**7** findings. ', 'See [metrics](#/metrics?severity=high).'));
    render(shell(api));
    const dialog = await openPanel();
    await userEvent.click(within(dialog).getByRole('button', { name: STARTER_QUESTIONS[0] }));
    expect(sendMessage.mock.calls[0][0]).toEqual({ text: STARTER_QUESTIONS[0] });
    const list = await within(dialog).findByRole('list', { name: 'Conversation' });
    expect(await within(list).findByText('findings.', { exact: false })).toBeInTheDocument();
    expect(within(list).getByRole('link', { name: 'metrics' })).toHaveAttribute('href', '#/?severity=high');
    const live = within(dialog).getByRole('status');
    await waitFor(() => expect(live).toHaveTextContent('There are 7 findings. See metrics.'));
    expect(await within(dialog).findByRole('button', { name: 'Show the backlog' })).toBeInTheDocument();
    expect(await within(dialog).findByText('13 of 30 messages used today')).toBeInTheDocument();
    // The conversation id of the first turn is reused for the next one.
    await userEvent.type(within(dialog).getByLabelText('Ask the assistant'), 'And now?{Enter}');
    expect(sendMessage.mock.calls[1][0]).toEqual({ conversationId: 'c9', text: 'And now?' });
  });
  it('Enter sends and Shift+Enter adds a new line', async () => {
    const { api, sendMessage } = fakeChat(answer('ok'));
    render(shell(api));
    const dialog = await openPanel();
    const box = within(dialog).getByLabelText('Ask the assistant');
    await userEvent.type(box, 'line one{Shift>}{Enter}{/Shift}line two');
    expect(box).toHaveValue('line one\nline two');
    expect(sendMessage).not.toHaveBeenCalled();
    await userEvent.keyboard('{Enter}');
    expect(sendMessage.mock.calls[0][0]).toEqual({ text: 'line one\nline two' });
  });
  it('caps the input at 2000 and shows the counter only near the limit', async () => {
    render(shell(fakeChat().api));
    const dialog = await openPanel();
    const box = within(dialog).getByLabelText('Ask the assistant');
    expect(box).toHaveAttribute('maxlength', '2000');
    await userEvent.type(box, 'abc');
    expect(within(dialog).queryByText('3/2000')).toBeNull();
    fireEvent.change(box, { target: { value: 'x'.repeat(1700) } });
    expect(within(dialog).getByText('1700/2000')).toBeInTheDocument();
  });
  it('renders the starter questions as a grid of cards and sends one on click', async () => {
    const { api, sendMessage } = fakeChat(answer('ok'));
    render(shell(api));
    const dialog = await openPanel();
    const grid = within(dialog).getByRole('list', { name: 'Starter questions' });
    expect(within(grid).getAllByRole('button')).toHaveLength(STARTER_QUESTIONS.length);
    expect(within(dialog).getByText('Reads data · you save dashboards · stored 30 days')).toBeInTheDocument();
    await userEvent.click(within(grid).getByRole('button', { name: STARTER_QUESTIONS[2] }));
    expect(sendMessage.mock.calls[0][0]).toEqual({ text: STARTER_QUESTIONS[2] });
  });
  it('shows tool steps as chips while streaming and removes them when done', async () => {
    let finish: () => void = () => {};
    const { api } = fakeChat(
      (on) =>
        new Promise<void>((resolve) => {
          on({ type: 'meta', conversationId: 'c9', quota });
          on({ type: 'tool', name: 'get_metrics_summary' });
          on({ type: 'tool', name: 'search_threads' });
          finish = () => {
            on({ type: 'delta', text: 'Done.' });
            on({ type: 'done', messageId: 'm9', usage: { inputTokens: 1, outputTokens: 1, toolCalls: 2 }, quota });
            resolve();
          };
        }),
    );
    render(shell(api));
    const dialog = await openPanel();
    await userEvent.type(within(dialog).getByLabelText('Ask the assistant'), 'q{Enter}');
    const steps = await within(dialog).findByRole('list', { name: 'Assistant steps' });
    expect(within(steps).getByText('Reading metrics…')).toBeInTheDocument();
    expect(within(steps).getByText('Searching threads…')).toHaveClass('is-active');
    act(() => finish());
    expect(await within(within(dialog).getByRole('list', { name: 'Conversation' })).findByText('Done.')).toBeInTheDocument();
    expect(within(dialog).queryByRole('list', { name: 'Assistant steps' })).toBeNull();
  });
  it('copies the answer to the clipboard', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    const { api } = fakeChat(answer('Copy **me**'));
    render(shell(api));
    const dialog = await openPanel();
    await user.type(within(dialog).getByLabelText('Ask the assistant'), 'q{Enter}');
    await user.click(await within(dialog).findByRole('button', { name: 'Copy answer' }));
    expect(writeText).toHaveBeenCalledWith('Copy **me**');
    expect(await within(dialog).findByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });
  it('disables the composer and starters when the daily quota is exhausted', async () => {
    const { api } = fakeChat(async () => {}, { getUsage: vi.fn(async () => ({ used: 30, limit: 30 })) });
    render(shell(api));
    const dialog = await openPanel();
    expect(await within(dialog).findByText('30 of 30 messages used today (limit reached)')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Ask the assistant')).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Send' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: STARTER_QUESTIONS[0] })).toBeDisabled();
  });
  it('shows the quota message with no retry for a stored-nothing failure and restores the input flow', async () => {
    const { api } = fakeChat(async () => {
      throw new Error("You reached today's limit of 30 messages. It resets at 00:00 UTC.");
    });
    render(shell(api));
    const dialog = await openPanel();
    await userEvent.type(within(dialog).getByLabelText('Ask the assistant'), 'hello{Enter}');
    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent("You reached today's limit of 30 messages. It resets at 00:00 UTC.");
    expect(alert).toHaveClass('chat-callout-quota');
    expect(within(dialog).queryByRole('list', { name: 'Conversation' })).toBeNull();
  });
  it('shows a stream error with Retry that sends the same question again', async () => {
    let calls = 0;
    const { api, sendMessage } = fakeChat(async (on) => {
      calls += 1;
      if (calls === 1) {
        on({ type: 'meta', conversationId: 'c9', quota });
        on({ type: 'delta', text: 'partial' });
        on({ type: 'error', code: 'throttled' });
        return;
      }
      await answer('Second try')(on);
    });
    render(shell(api));
    const dialog = await openPanel();
    await userEvent.type(within(dialog).getByLabelText('Ask the assistant'), 'question one{Enter}');
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('The assistant is busy. Try again in a moment.');
    expect(within(dialog).queryByText('partial')).toBeNull();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Retry' }));
    expect(await within(within(dialog).getByRole('list', { name: 'Conversation' })).findByText('Second try')).toBeInTheDocument();
    expect(sendMessage.mock.calls[1][0]).toEqual({ conversationId: 'c9', text: 'question one' });
    expect(within(dialog).queryByRole('alert')).toBeNull();
  });
  it('Stop aborts the request and keeps the partial answer marked as stopped', async () => {
    const { api } = fakeChat(
      (on, signal) =>
        new Promise<void>((_resolve, reject) => {
          on({ type: 'meta', conversationId: 'c9', quota });
          on({ type: 'delta', text: 'Working on it' });
          signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        }),
    );
    render(shell(api));
    const dialog = await openPanel();
    await userEvent.type(within(dialog).getByLabelText('Ask the assistant'), 'slow one{Enter}');
    await within(dialog).findByText('Working on it');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Stop' }));
    expect(await within(dialog).findByText('(stopped)')).toBeInTheDocument();
    expect(within(dialog).queryByRole('alert')).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Send' })).toBeDisabled();
  });
  it('opens a past conversation, starts a new chat and deletes with a confirm step', async () => {
    const { api } = fakeChat();
    render(shell(api));
    const dialog = await openPanel();
    await userEvent.click(within(dialog).getByRole('button', { name: 'History' }));
    await userEvent.click(await within(dialog).findByRole('button', { name: /^Earlier question/ }));
    expect(await within(dialog).findByText('Earlier answer')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'New chat' }));
    expect(within(dialog).getByRole('heading', { name: 'Ask about your security findings' })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'History' }));
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Delete conversation: Earlier question' }));
    expect(api.deleteConversation).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm delete' }));
    expect(api.deleteConversation).toHaveBeenCalledWith('c1');
    expect(await within(dialog).findByText(/No conversations yet/)).toBeInTheDocument();
  });
});

describe('assistant panel: guardrail', () => {
  it('replaces the streamed text with the friendly message, shows the badge and offers no Retry', async () => {
    const { api } = fakeChat(async (on) => {
      on({ type: 'meta', conversationId: 'c9', quota });
      on({ type: 'delta', text: 'partial-secret-text' });
      on({ type: 'blocked', messageId: 'm9', direction: 'output', quota });
    });
    render(shell(api));
    const dialog = await openPanel();
    await userEvent.type(within(dialog).getByLabelText('Ask the assistant'), 'hello{Enter}');
    const list = await within(dialog).findByRole('list', { name: 'Conversation' });
    expect(await within(list).findByText('Blocked by guardrail')).toBeInTheDocument();
    expect(within(list).getByText(GUARDRAIL_ASSISTANT_BLOCKED_TEXT)).toBeInTheDocument();
    expect(within(dialog).queryByText(/partial-secret-text/)).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(within(dialog).queryByRole('alert')).toBeNull();
    expect(within(dialog).getByRole('status')).toHaveTextContent('Blocked by guardrail');
    expect(within(dialog).getByText('13 of 30 messages used today')).toBeInTheDocument();
  });
  it('shows the badge for a stored blocked message', async () => {
    const stored: ChatMessage[] = [
      { id: 'm1', role: 'user', content: 'bad question', createdAt: '2026-01-01T00:00:00Z' },
      { id: 'm2', role: 'assistant', content: GUARDRAIL_ASSISTANT_BLOCKED_TEXT, createdAt: '2026-01-01T00:00:01Z', blocked: true },
    ];
    const { api } = fakeChat(async () => {}, { getMessages: vi.fn(async () => stored) });
    render(shell(api));
    const dialog = await openPanel();
    await userEvent.click(within(dialog).getByRole('button', { name: 'History' }));
    await userEvent.click(await within(dialog).findByRole('button', { name: /^Earlier question/ }));
    const list = await within(dialog).findByRole('list', { name: 'Conversation' });
    expect(within(list).getByText('Blocked by guardrail')).toBeInTheDocument();
    expect(within(list).getByText(GUARDRAIL_ASSISTANT_BLOCKED_TEXT)).toBeInTheDocument();
  });
});
describe('assistant markdown safety', () => {
  it('neutralizes scripts, javascript: links, images and external links; keeps app and GitHub links', async () => {
    const md = [
      '<script>window.__pwned = 1</script>',
      '[bad](javascript:alert(1))',
      '[ext](https://evil.example/x)',
      '![img](https://evil.example/i.png)',
      '[app](#/metrics?severity=critical)',
      '[gh](https://github.com/acme/api/pull/1)',
    ].join('\n\n');
    const { api } = fakeChat(answer(md));
    const { container } = render(shell(api));
    const dialog = await openPanel();
    await userEvent.type(within(dialog).getByLabelText('Ask the assistant'), 'x{Enter}');
    const list = await within(dialog).findByRole('list', { name: 'Conversation' });
    await within(list).findByRole('link', { name: 'app' });
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(within(list).queryByRole('link', { name: 'bad' })).toBeNull();
    expect(within(list).queryByRole('link', { name: 'ext' })).toBeNull();
    expect(within(list).getByText('bad')).toBeInTheDocument();
    expect(within(list).getByText('ext')).toBeInTheDocument();
    const gh = within(list).getByRole('link', { name: 'gh' });
    expect(gh).toHaveAttribute('href', 'https://github.com/acme/api/pull/1');
    expect(gh).toHaveAttribute('rel', 'noopener noreferrer');
    expect(gh).toHaveAttribute('target', '_blank');
    await userEvent.click(within(list).getByRole('link', { name: 'app' }));
    expect(window.location.hash).toBe('#/?severity=critical');
    expect(screen.getByRole('dialog', { name: 'Assistant' })).toBeInTheDocument();
  });
});

describe('assistant in the public demo', () => {
  it('shows a blurred, inert preview behind a trial offer and never sends a message', async () => {
    const { api, sendMessage } = fakeChat(answer('should not run'));
    const exitDemo = vi.fn();
    render(
      <DataProvider source={sourceFromRows(demoRows, { chat: api })}>
        <AppShell active="list" exitDemo={exitDemo}>
          <p>page</p>
        </AppShell>
      </DataProvider>,
    );
    const panel = await openPanel();
    expect(within(panel).getByRole('heading', { name: 'The AI assistant is part of a guided trial' })).toBeInTheDocument();
    expect(within(panel).getByText('Available in a guided trial')).toBeInTheDocument();
    expect(within(panel).queryByLabelText('Ask the assistant')).not.toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'New chat' })).not.toBeInTheDocument();
    expect(panel.querySelector('.chat-lock-preview')).toHaveAttribute('inert');
    const trial = within(panel).getByRole('link', { name: 'Request a trial' });
    expect(trial).toHaveAttribute('href', 'https://www.linkedin.com/in/daniel-morales-yusty/');
    expect(trial).toHaveAttribute('target', '_blank');
    expect(trial).toHaveAttribute('rel', expect.stringContaining('noopener'));
    await userEvent.click(within(panel).getByRole('button', { name: 'Already a customer? Sign in' }));
    expect(window.location.hash).toBe('#/signin');
    expect(sendMessage).not.toHaveBeenCalled();
    expect(within(panel).getByRole('button', { name: 'Close assistant' })).toBeInTheDocument();
  });
  it('builds a prefilled trial email only when a contact address is configured', async () => {
    const { trialHref } = await import('./ChatPanel');
    expect(trialHref('')).toBe('');
    const href = trialHref('sales@example.com');
    expect(href.startsWith('mailto:sales@example.com?subject=')).toBe(true);
    expect(decodeURIComponent(href)).toContain('FindingTrail trial request');
  });
});

describe('assistant in demo mode', () => {
  it('labels the answer as a sample and replies deterministically from demo data', async () => {
    const run = async () => {
      const { unmount } = render(
        <DataProvider source={createDemoSource()}>
          <AppShell active="list" role="viewer"><p>page</p></AppShell>
        </DataProvider>,
      );
      const dialog = await openPanel();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Which critical findings were merged and are still unresolved?' }));
      const list = await within(dialog).findByRole('list', { name: 'Conversation' });
      // The demo responder simulates streaming; on a busy machine it can take longer than the 1 s default.
      await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Send' })).toBeInTheDocument(), { timeout: 10_000 });
      await within(list).findByText(/^\d+ critical findings were merged/, undefined, { timeout: 10_000 });
      expect(within(list).getByText('Sample answer (no model call)')).toBeInTheDocument();
      const text = list.querySelector('.chat-assistant')!.textContent;
      unmount();
      return text;
    };
    const first = await run();
    cleanup();
    expect(await run()).toBe(first);
  });
});

describe('assistant dashboard preview', () => {
  const draft = (() => {
    const r = parseDashboardDraft({ title: 'Risk overview', spec: { version: 1, widgets: [{ id: 'open-kpi', type: 'kpi', metric: 'open', title: 'Open findings' }, { id: 'trend', type: 'trend' }] } });
    if (!r.ok) throw new Error(r.message);
    return r.draft;
  })();
  const proposal: Script = async (on) => {
    on({ type: 'meta', conversationId: 'c9', quota });
    on({ type: 'tool', name: 'propose_dashboard' });
    on({ type: 'dashboard', draft });
    on({ type: 'delta', text: 'Here is a draft. It is not saved yet.' });
    on({ type: 'done', messageId: 'm9', usage: { inputTokens: 1, outputTokens: 1, toolCalls: 1 }, quota });
  };
  function fakeDashboards(create: DashboardsApi['create'] = vi.fn(async () => ({ id: 'd1' }) as never)): DashboardsApi {
    return { sample: false, list: vi.fn(async () => []), create, update: vi.fn(), remove: vi.fn(), setPublished: vi.fn() };
  }
  function withDashboards(api: ChatApi, dashboards?: DashboardsApi) {
    const source: DataSource = sourceFromRows(demoRows, { chat: api, ...(dashboards ? { dashboards } : { dashboards: undefined }) });
    return (
      <DataProvider source={source}>
        <AppShell active="list" role="viewer"><p>page</p></AppShell>
      </DataProvider>
    );
  }
  async function ask(dialog: HTMLElement, text = 'Build a dashboard') {
    await userEvent.type(within(dialog).getByLabelText('Ask the assistant'), `${text}{Enter}`);
    return within(dialog).findByRole('region', { name: 'Dashboard preview: Risk overview' });
  }
  it('renders the live preview with real widgets and writes nothing until Save is clicked', async () => {
    const dashboards = fakeDashboards();
    render(withDashboards(fakeChat(proposal).api, dashboards));
    const dialog = await openPanel();
    const card = await ask(dialog);
    expect(await within(card).findByText('Open findings')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Save to Metrics' })).toBeEnabled();
    expect(dashboards.create).not.toHaveBeenCalled();
  });
  it('opens the full-size preview, saves from it and closes with Escape back to the button', async () => {
    const dashboards = fakeDashboards();
    render(withDashboards(fakeChat(proposal).api, dashboards));
    const dialog = await openPanel();
    const card = await ask(dialog);
    const opener = await within(card).findByRole('button', { name: 'View full size' });
    await userEvent.click(opener);
    const full = await screen.findByRole('dialog', { name: 'Full-size preview: Risk overview' });
    expect(within(full).getByText('Preview · not saved yet')).toBeInTheDocument();
    expect(within(full).getByText('Open findings')).toBeInTheDocument();
    await userEvent.click(within(full).getByRole('button', { name: 'Save to Metrics' }));
    expect(dashboards.create).toHaveBeenCalledTimes(1);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Full-size preview: Risk overview' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Assistant' })).toBeInTheDocument();
  });
  it('saves once with the validated draft on an explicit click and shows the saved state', async () => {
    const dashboards = fakeDashboards();
    render(withDashboards(fakeChat(proposal).api, dashboards));
    const dialog = await openPanel();
    const card = await ask(dialog);
    await userEvent.click(within(card).getByRole('button', { name: 'Save to Metrics' }));
    await within(card).findByText(/Saved\./);
    expect(dashboards.create).toHaveBeenCalledTimes(1);
    expect(dashboards.create).toHaveBeenCalledWith(draft);
    expect(within(card).queryByRole('button', { name: 'Save to Metrics' })).toBeNull();
    expect(within(card).getByRole('link', { name: 'Open My dashboards' })).toHaveAttribute('href', '#/metrics?board=mine');
  });
  it('shows the error (for example the dashboard cap) and allows another try', async () => {
    const create = vi.fn().mockRejectedValueOnce(new Error('You reached the limit of 20 dashboards. Delete one first.')).mockResolvedValue({ id: 'd1' });
    render(withDashboards(fakeChat(proposal).api, fakeDashboards(create)));
    const dialog = await openPanel();
    const card = await ask(dialog);
    await userEvent.click(within(card).getByRole('button', { name: 'Save to Metrics' }));
    expect(await within(card).findByRole('alert')).toHaveTextContent('You reached the limit of 20 dashboards');
    await userEvent.click(within(card).getByRole('button', { name: 'Save to Metrics' }));
    await within(card).findByText(/Saved\./);
    expect(create).toHaveBeenCalledTimes(2);
  });
  it('Refine focuses the composer without sending, and the next message carries the draft', async () => {
    const { api, sendMessage } = fakeChat(proposal);
    render(withDashboards(api, fakeDashboards()));
    const dialog = await openPanel();
    const card = await ask(dialog);
    expect(sendMessage.mock.calls[0][0]).toEqual({ text: 'Build a dashboard' });
    await userEvent.click(within(card).getByRole('button', { name: 'Refine' }));
    expect(sendMessage).toHaveBeenCalledTimes(1);
    const box = within(dialog).getByLabelText('Ask the assistant');
    expect(box).toHaveFocus();
    expect(box).toHaveAttribute('placeholder', expect.stringContaining('add Wiz trend'));
    await userEvent.type(box, 'add a trend{Enter}');
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(2));
    expect(sendMessage.mock.calls[1][0]).toEqual({ conversationId: 'c9', text: 'add a trend', draft });
  });
  it('hides Save when there is no dashboards API', async () => {
    render(withDashboards(fakeChat(proposal).api));
    const dialog = await openPanel();
    const card = await ask(dialog);
    expect(within(card).queryByRole('button', { name: 'Save to Metrics' })).toBeNull();
    expect(within(card).getByRole('button', { name: 'Refine' })).toBeInTheDocument();
  });
  it('demo flow: proposes a sample dashboard and saves it to the in-memory API', async () => {
    const source = createDemoSource();
    render(
      <DataProvider source={source}>
        <AppShell active="list" role="viewer"><p>page</p></AppShell>
      </DataProvider>,
    );
    const dialog = await openPanel();
    await userEvent.type(within(dialog).getByLabelText('Ask the assistant'), 'Build me a dashboard{Enter}');
    const card = await within(dialog).findByRole('region', { name: /Dashboard preview: Sample risk overview/ });
    expect(within(card).getByText('Preview · Sample')).toBeInTheDocument();
    await userEvent.click(within(card).getByRole('button', { name: 'Save to Metrics' }));
    await within(card).findByText(/Saved\./);
    const saved = await source.dashboards!.list();
    expect(saved).toHaveLength(1);
    expect(saved[0].title).toBe('Sample risk overview');
  });
});
describe('assistant panel: dashboard offer', () => {
  it('offers to create a dashboard under an answer with figures and sends the request', async () => {
    const { api, sendMessage } = fakeChat(answer('There are **232 open findings**.\n\n| Repository | Open |\n|---|---:|\n| o/a | 102 |\n| o/b | 29 |'));
    render(shell(api));
    const dialog = await openPanel();
    await userEvent.click(within(dialog).getAllByRole('button', { name: /\?$|\.$/ })[0]!);
    const offer = await within(dialog).findByRole('button', { name: 'Create a dashboard from this' });
    expect(within(dialog).getByRole('button', { name: 'Show the backlog' })).toBeInTheDocument();
    await userEvent.click(offer);
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(2));
    expect(sendMessage.mock.calls[1]![0]).toMatchObject({ text: DASHBOARD_FROM_ANSWER });
  });
  it('does not offer it for an answer without figures', async () => {
    const { api } = fakeChat(answer('Open Admin and press Connect GitHub.'));
    render(shell(api));
    const dialog = await openPanel();
    await userEvent.click(within(dialog).getAllByRole('button', { name: /\?$|\.$/ })[0]!);
    await within(dialog).findByRole('button', { name: 'Show the backlog' });
    expect(within(dialog).queryByRole('button', { name: 'Create a dashboard from this' })).toBeNull();
  });
  it('detects data answers', () => {
    expect(offersDashboard({ role: 'assistant', content: '**76 critical** findings' })).toBe(true);
    expect(offersDashboard({ role: 'assistant', content: '**76 critical**', dashboard: {} })).toBe(false);
    expect(offersDashboard({ role: 'assistant', content: 'See the Admin page.' })).toBe(false);
    expect(offersDashboard({ role: 'user', content: '| a | 1 |' })).toBe(false);
  });
});
