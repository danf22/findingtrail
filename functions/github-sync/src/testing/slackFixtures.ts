import type { Ctx, SecretStore } from '../context';
import { fakeDb } from './fakeDb';
type Rec = Record<string, unknown>;
export const NOW = Date.parse('2026-02-10T00:00:00Z');
export const ENABLED_AT = '2026-02-01T00:00:00Z';
export const HOOK = 'https://hooks.slack.com' + '/services/T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX';
export const AFTER = '2026-02-05T00:00:00Z';
export const BEFORE = '2026-01-20T00:00:00Z';
export const thread = (id: string, o: Rec = {}): Rec => ({
  id, repo: 'acme/a', pr_number: 1, kind: 'thread', tool: 'aikido', finding_type: 'sql_injection', severity: 'critical', resolved: false, first_dev_reply_at: null, created_at: AFTER, ...o,
});
export function fakeStore(initial: string | null = HOOK): SecretStore & { value: string | null } {
  const s = {
    value: initial,
    get: async () => s.value,
    put: async (v: string) => void (s.value = v),
    remove: async () => void (s.value = null),
  };
  return s;
}
export interface FakeSlack {
  fetch: typeof fetch;
  calls: { url: string; body: { text: string; blocks: unknown[] } }[];
  responses: (() => Response | Promise<Response>)[];
}
/** fake fetch: answers 200 unless a queued response is left. */
export function fakeSlack(): FakeSlack {
  const calls: FakeSlack['calls'] = [];
  const responses: FakeSlack['responses'] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) });
    const next = responses.shift();
    return next ? next() : new Response('ok', { status: 200 });
  }) as unknown as typeof fetch;
  return { fetch: f, calls, responses };
}
export function setup(o: { config?: Rec; seed?: Record<string, Rec[]>; store?: string | null; now?: number } = {}) {
  const db = fakeDb({
    app_config: [{ id: 'singleton', slack_enabled: true, slack_enabled_at: ENABLED_AT, slack_connected_at: ENABLED_AT, slack_rule_new_finding: true, slack_min_severity: 'high', slack_rule_merged_open: true, slack_rule_no_reply: true, slack_no_reply_hours: 48, ...o.config }],
    ...o.seed,
  });
  const slack = fakeSlack();
  const store = fakeStore(o.store === undefined ? HOOK : o.store);
  const logs: Rec[] = [];
  const sleeps: number[] = [];
  let now = o.now ?? NOW;
  const ctx = {
    service: db.db,
    now: () => now,
    log: (e: Rec) => logs.push(e),
    fetch: slack.fetch,
    slackWebhook: store,
    appUrl: 'https://app.example.test',
    sleep: async (ms: number) => void sleeps.push(ms),
  } as unknown as Ctx;
  return { ctx, db, slack, store, logs, sleeps, setNow: (n: number) => (now = n) };
}
