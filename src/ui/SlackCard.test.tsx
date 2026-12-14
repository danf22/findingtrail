// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../test/setup';
import { createDemoSource } from '../data/demoSource';
import type { AdminApi, SlackSettings, SlackStatus } from '../data/types';
import { SlackCard } from './SlackCard';

const URL_TEXT = 'https://hooks.slack.com' + '/services/T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX';
const disconnected: SlackStatus = { available: true, connected: false, last4: null, connectedAt: null };
const connected: SlackStatus = { available: true, connected: true, last4: 'XXXX', connectedAt: '2026-01-22T10:00:00Z' };
const defaults: SlackSettings = { enabled: false, newFinding: true, minSeverity: 'high', mergedOpen: true, noReply: true, noReplyHours: 48 };

function fakeApi(over: Partial<AdminApi> = {}, state: { status: SlackStatus } = { status: disconnected }) {
  return {
    getSlackStatus: vi.fn(async () => state.status),
    connectSlack: vi.fn(async () => {
      state.status = connected;
      return connected;
    }),
    testSlack: vi.fn(async () => {}),
    disconnectSlack: vi.fn(async () => {
      state.status = disconnected;
    }),
    getSlackSettings: vi.fn(async () => ({ ...defaults })),
    setSlackSettings: vi.fn(async () => {}),
    ...over,
  } as unknown as AdminApi;
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const ready = async () => {
  const card = await screen.findByRole('region', { name: 'Slack notifications' });
  await screen.findByText('Notification settings');
  return card;
};

describe('SlackCard', () => {
  it('connects a webhook, clears the field and never shows the URL', async () => {
    const api = fakeApi();
    const { container } = render(<SlackCard api={api} readOnly={false} />);
    await ready();
    const input = screen.getByLabelText('Slack webhook URL');
    expect(input).toHaveAttribute('type', 'password');
    expect(input).toHaveAttribute('autocomplete', 'off');
    await userEvent.type(input, URL_TEXT);
    await userEvent.click(screen.getByRole('button', { name: 'Connect Slack' }));
    await waitFor(() => expect(api.connectSlack).toHaveBeenCalledWith(URL_TEXT));
    expect(await screen.findByText(/webhook ending in XXXX\. Send a test message/)).toBeInTheDocument();
    expect(screen.getByLabelText('Replace the Slack webhook URL')).toHaveValue('');
    expect(container.textContent).not.toContain('hooks.slack.com/services');
  });
  it('keeps the master switch disabled until a webhook is connected', async () => {
    render(<SlackCard api={fakeApi()} readOnly={false} />);
    await ready();
    expect(screen.getByLabelText('Send Slack notifications')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Send test message' })).not.toBeInTheDocument();
  });
  it('sends a test message and reports the result', async () => {
    const api = fakeApi({}, { status: connected });
    render(<SlackCard api={api} readOnly={false} />);
    await ready();
    await userEvent.click(screen.getByRole('button', { name: 'Send test message' }));
    expect(await screen.findByText('Test message sent. Check your Slack channel.')).toBeInTheDocument();
    expect(api.testSlack).toHaveBeenCalledTimes(1);
  });
  it('shows a fixed error message and not any upstream text', async () => {
    const api = fakeApi({ testSlack: vi.fn(async () => { throw new Error('Slack did not accept the message. Check that the webhook is still active.'); }) }, { status: connected });
    render(<SlackCard api={api} readOnly={false} />);
    await ready();
    await userEvent.click(screen.getByRole('button', { name: 'Send test message' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Slack did not accept the message. Check that the webhook is still active.');
  });
  it('disconnects only after confirmation', async () => {
    const api = fakeApi({}, { status: connected });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<SlackCard api={api} readOnly={false} />);
    await ready();
    await userEvent.click(screen.getByRole('button', { name: 'Disconnect Slack' }));
    expect(api.disconnectSlack).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Disconnect Slack' }));
    await waitFor(() => expect(api.disconnectSlack).toHaveBeenCalledTimes(1));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(await screen.findByText(/Not connected/)).toBeInTheDocument();
  });
  it('saves the switch, the rules, the severity and the hours', async () => {
    const api = fakeApi({}, { status: connected });
    render(<SlackCard api={api} readOnly={false} />);
    await ready();
    await userEvent.click(screen.getByLabelText('Send Slack notifications'));
    await userEvent.click(screen.getByLabelText(/Pull request merged with an open critical or high finding/));
    await userEvent.selectOptions(screen.getByLabelText(/Minimum severity/), 'critical');
    const hours = screen.getByLabelText('after (hours)');
    await userEvent.clear(hours);
    await userEvent.type(hours, '72');
    await userEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() =>
      expect(api.setSlackSettings).toHaveBeenCalledWith({ enabled: true, newFinding: true, minSeverity: 'critical', mergedOpen: false, noReply: true, noReplyHours: 72 }),
    );
    expect(await screen.findByText('Slack settings saved.')).toBeInTheDocument();
  });
  it('rejects hours outside 1 to 720 without saving', async () => {
    const api = fakeApi({}, { status: connected });
    render(<SlackCard api={api} readOnly={false} />);
    await ready();
    const hours = screen.getByLabelText('after (hours)');
    for (const bad of ['0', '721', '1.5']) {
      await userEvent.clear(hours);
      await userEvent.type(hours, bad);
      await userEvent.click(screen.getByRole('button', { name: 'Save settings' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Enter a whole number of hours from 1 to 720.');
    }
    expect(api.setSlackSettings).not.toHaveBeenCalled();
  });
  it('is read-only for auditors: no forms, no buttons, disabled controls', async () => {
    const api = fakeApi({}, { status: connected });
    render(<SlackCard api={api} readOnly />);
    await ready();
    expect(screen.getByText(/ending in/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Slack webhook URL/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Send Slack notifications')).toBeDisabled();
    expect(screen.getByLabelText('after (hours)')).toBeDisabled();
  });
  it('shows a disabled panel with an explanation in demo mode and makes no network call', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const admin = createDemoSource().admin!;
    render(<SlackCard api={admin} readOnly={false} />);
    expect(await screen.findByText(/not available in demo mode/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it('does not load settings when Slack is unavailable', async () => {
    const api = fakeApi({}, { status: { ...disconnected, available: false } });
    render(<SlackCard api={api} readOnly={false} />);
    await screen.findByText(/not available in demo mode/);
    expect(api.getSlackSettings).not.toHaveBeenCalled();
  });
});
