import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { AdminApi, SlackSettings } from '../data/types';
import { ErrorState, Loading } from './states';
import { useAsync } from './useAsync';

const TITLE = 'Slack notifications';
const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');
const MIN_HOURS = 1;
const MAX_HOURS = 720;

function Panel({ children }: { children: ReactNode }) {
  return (
    <section className="panel admin-section" aria-label={TITLE}>
      <h3>{TITLE}</h3>
      {children}
    </section>
  );
}

/**
 * Slack: one incoming webhook kept in SSM by the sync function (never shown again), a master switch and three rules.
 * The sync function sends the messages after each scheduled sync; this card only stores the webhook and the settings.
 */
export function SlackCard({ api, readOnly }: { api: AdminApi; readOnly: boolean }) {
  const [version, setVersion] = useState(0);
  const status = useAsync(() => api.getSlackStatus(), `slack:${version}`);
  const available = status.state.status === 'ready' && status.state.data.available;
  // Settings are read only when the webhook can be used; the demo and builds without a sync endpoint make no call.
  const loaded = useAsync(async () => (available ? await api.getSlackSettings() : null), `slack-settings:${version}:${available}`);
  const [draft, setDraft] = useState<SlackSettings | null>(null);
  const [url, setUrl] = useState('');
  const [hours, setHours] = useState('48');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    if (loaded.state.status === 'ready' && loaded.state.data) {
      setDraft(loaded.state.data);
      setHours(String(loaded.state.data.noReplyHours));
    }
  }, [loaded.state]);

  async function run(fn: () => Promise<string>, reload = true) {
    setBusy(true);
    setNotice(null);
    try {
      setNotice({ ok: true, text: await fn() });
      if (reload) setVersion((v) => v + 1);
    } catch (e) {
      setNotice({ ok: false, text: message(e) });
    } finally {
      setBusy(false);
    }
  }

  if (status.state.status === 'loading') return <Panel><Loading label="Loading the Slack settings" rows={1} /></Panel>;
  if (status.state.status === 'error') return <Panel><ErrorState message="Could not load the Slack settings." retry={status.retry} /></Panel>;
  const s = status.state.data;
  if (!s.available) {
    return (
      <Panel>
        <p className="panel-note">Slack notifications are not available in demo mode or in a deployment without the sync function. Nothing is sent.</p>
      </Panel>
    );
  }
  if (loaded.state.status === 'loading' || (loaded.state.status === 'ready' && !draft)) return <Panel><Loading label="Loading the Slack settings" rows={1} /></Panel>;
  if (loaded.state.status === 'error' || !draft) return <Panel><ErrorState message="Could not load the Slack settings." retry={loaded.retry} /></Panel>;

  const hoursNumber = Number(hours);
  const hoursValid = hours.trim() !== '' && Number.isInteger(hoursNumber) && hoursNumber >= MIN_HOURS && hoursNumber <= MAX_HOURS;
  const edit = (patch: Partial<SlackSettings>) => setDraft({ ...draft, ...patch });
  const locked = readOnly || busy;

  const connect = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const r = await api.connectSlack(url.trim());
      setUrl('');
      return `Connected a Slack webhook ending in ${r.last4 ?? '····'}. Send a test message, then turn notifications on.`;
    });
  };
  const test = () => run(async () => {
    await api.testSlack();
    return 'Test message sent. Check your Slack channel.';
  }, false);
  const disconnect = () => {
    if (!window.confirm('Disconnect Slack? The webhook is deleted and notifications are switched off.')) return;
    void run(async () => {
      await api.disconnectSlack();
      return 'Slack disconnected. Notifications are off.';
    });
  };
  const save = () => {
    if (!hoursValid) {
      setNotice({ ok: false, text: `Enter a whole number of hours from ${MIN_HOURS} to ${MAX_HOURS}.` });
      return;
    }
    void run(async () => {
      await api.setSlackSettings({ ...draft, noReplyHours: hoursNumber });
      return 'Slack settings saved.';
    });
  };

  return (
    <Panel>
      {s.connected ? (
        <p>Connected to a Slack webhook ending in <strong>{s.last4 ?? '····'}</strong>{s.connectedAt ? <> since {s.connectedAt.slice(0, 10)}</> : null}. The URL is never shown.</p>
      ) : (
        <p className="panel-note">Not connected. Notifications are off until you add a Slack incoming webhook.</p>
      )}
      {readOnly ? null : (
        <>
          <form className="gitlab-form" onSubmit={connect} aria-label="Connect Slack">
            <div className="admin-field">
              <label htmlFor="slack-webhook">{s.connected ? 'Replace the Slack webhook URL' : 'Slack webhook URL'}</label>
              <input id="slack-webhook" type="password" autoComplete="off" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://hooks.slack.com/services/…" />
            </div>
            <button type="submit" className="btn-primary" disabled={busy || url.trim() === ''}>{busy ? 'Working…' : s.connected ? 'Replace webhook' : 'Connect Slack'}</button>
          </form>
          {s.connected ? (
            <p>
              <button type="button" onClick={() => void test()} disabled={busy}>Send test message</button>{' '}
              <button type="button" onClick={disconnect} disabled={busy}>Disconnect Slack</button>
            </p>
          ) : null}
        </>
      )}
      <fieldset className="admin-field" disabled={locked}>
        <legend>Notification settings</legend>
        <p>
          <label>
            <input type="checkbox" checked={draft.enabled && s.connected} disabled={locked || !s.connected} onChange={(e) => edit({ enabled: e.target.checked })} />{' '}
            Send Slack notifications
          </label>
        </p>
        {s.connected ? null : <p className="panel-note">Connect a webhook to turn notifications on.</p>}
        <p>
          <label>
            <input type="checkbox" checked={draft.newFinding} onChange={(e) => edit({ newFinding: e.target.checked })} /> New finding at or above the minimum severity
          </label>
        </p>
        <p>
          <label htmlFor="slack-min-severity">Minimum severity for new findings </label>
          <select id="slack-min-severity" value={draft.minSeverity} onChange={(e) => edit({ minSeverity: e.target.value === 'critical' ? 'critical' : 'high' })}>
            <option value="high">High and critical</option>
            <option value="critical">Critical only</option>
          </select>
        </p>
        <p>
          <label>
            <input type="checkbox" checked={draft.mergedOpen} onChange={(e) => edit({ mergedOpen: e.target.checked })} /> Pull request merged with an open critical or high finding
          </label>
        </p>
        <p>
          <label>
            <input type="checkbox" checked={draft.noReply} onChange={(e) => edit({ noReply: e.target.checked })} /> Critical finding without a reply
          </label>{' '}
          <label htmlFor="slack-no-reply-hours">after (hours)</label>{' '}
          <input id="slack-no-reply-hours" type="number" min={MIN_HOURS} max={MAX_HOURS} step={1} value={hours} onChange={(e) => setHours(e.target.value)} aria-invalid={!hoursValid} />
        </p>
        {readOnly ? null : (
          <p><button type="button" className="btn-primary" onClick={save} disabled={busy}>Save settings</button></p>
        )}
      </fieldset>
      <p className="panel-note">
        Messages are sent after each scheduled sync (every 6 hours), once per finding and rule, and only for events after you turn notifications on. They contain the scanner,
        repository, pull request number, severity and a link, never comment text. The webhook is checked, stored encrypted in AWS Systems Manager Parameter Store and never shown again.
      </p>
      {notice ? <p role={notice.ok ? 'status' : 'alert'} className={notice.ok ? 'status-ok' : 'status-error'}>{notice.text}</p> : null}
    </Panel>
  );
}
