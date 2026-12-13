import type { DemoDataset } from '@findingtrail/domain';
import type { BackendClientLike, QueryLike } from './postgrestSource';
type Rec = Record<string, unknown>;
export interface FakeBackend {
  client: BackendClientLike;
  /** Ordered log of data-API calls: `from:<table>` and `rpc:<name>`. */
  calls: string[];
  rpcArgs: { fn: string; args?: Rec }[];
  /** Every `insert` call: table and values. */
  inserts: { table: string; values: Rec }[];
  /** Every `update` call: table, values and the `eq` filters. */
  updates: { table: string; values: Rec; eqs: [string, unknown][] }[];
  /** Every `delete` call: table and the `eq` filters. */
  deletes: { table: string; eqs: [string, unknown][] }[];
  tables: Record<string, Rec[]>;
  /** Largest `to - from + 1` requested by any query. */
  maxBlock: () => number;
}
/** Fake backend client serving a dataset in the database format (snake_case columns). Caps responses at `cap` rows like PostgREST. */
export function fakeBackendClient(
  ds: DemoDataset,
  opts: { cap?: number; failList?: boolean; failRpc?: boolean; failUpdate?: boolean; extraComments?: Rec[]; failInsert?: { code: string } } = {},
): FakeBackend {
  const cap = opts.cap ?? 1000;
  const calls: string[] = [];
  const rpcArgs: FakeBackend['rpcArgs'] = [];
  const updates: FakeBackend['updates'] = [];
  const deletes: FakeBackend['deletes'] = [];
  const inserts: FakeBackend['inserts'] = [];
  let maxBlock = 0;
  const tables: Record<string, Rec[]> = {
    repos: ds.repos.map((r) => ({
      full_name: r.fullName,
      source: 'demo',
      archived: r.archived,
      included: r.included,
      access_state: r.accessState,
      sync_state: 'done',
      last_sync_ok_at: r.lastSyncOkAt,
    })),
    sync_runs: [],
    threads: ds.threads.map((t) => ({
      id: t.id,
      repo: t.repo,
      pr_number: t.prNumber,
      kind: t.kind,
      tool: t.tool,
      path: t.path,
      line: t.line,
      finding_type: t.findingType,
      severity: t.severity,
      resolved: t.resolved,
      resolved_state: t.resolved ? 'resolved' : 'open',
      resolved_by: t.resolvedBy,
      resolved_by_kind: t.resolvedByKind,
      outdated: t.outdated,
      first_dev_reply_at: t.firstDevReplyAt,
      resolved_at: t.resolvedAt,
      created_at: t.createdAt,
    })),
    pull_requests: ds.pullRequests.map((p) => ({
      repo: p.repo,
      number: p.number,
      title: p.title,
      author: p.author,
      state: p.state,
      base_ref: p.baseRef,
      created_at: p.createdAt,
      merged_at: p.mergedAt,
      closed_at: p.closedAt,
      url: p.url,
      merged_with_open_finding: p.mergedWithOpenFinding,
    })),
    comments: [
      ...ds.comments.map((c) => ({
        github_id: c.githubId,
        thread_id: c.threadId,
        author: c.author,
        role: c.role,
        body: c.body,
        created_at: c.createdAt,
        updated_at: c.updatedAt,
        deleted: c.deleted,
        url: c.url,
      })),
      ...(opts.extraComments ?? []),
    ],
    metrics_snapshots: [],
    reply_classifications: [],
    ai_runs: [],
    chat_conversations: [],
    chat_messages: [],
    dashboards: [],
    app_config: [{ id: 'singleton', demo_mode: true, bot_pattern: 'aikido', tools: ds.appConfig.tools, ai_model_id: null, ai_max_tokens: null, ai_schedule_enabled: false, chat_daily_limit: 30, chat_global_daily_limit: 1000 }],
  };
  const cmp = (a: unknown, b: unknown) => (a! < b! ? -1 : a! > b! ? 1 : 0);
  function query(table: string, patch?: Rec, remove = false): QueryLike {
    const eqs: [string, unknown][] = [];
    const orders: [string, number][] = [];
    let window: [number, number] | null = null;
    const run = async () => {
      if (remove) {
        deletes.push({ table, eqs: [...eqs] });
        if (opts.failUpdate) return { data: null, error: { message: 'denied' } };
        tables[table] = (tables[table] ?? []).filter((r) => !eqs.every(([c, v]) => r[c] === v));
        return { data: null, error: null };
      }
      if (patch) {
        updates.push({ table, values: patch, eqs: [...eqs] });
        if (opts.failUpdate) return { data: null, error: { message: 'denied' } };
        for (const r of tables[table] ?? []) if (eqs.every(([c, v]) => r[c] === v)) Object.assign(r, patch);
        return { data: null, error: null };
      }
      if (opts.failList) return { data: null, error: { message: 'boom' } };
      let rows = (tables[table] ?? []).filter((r) => eqs.every(([c, v]) => r[c] === v));
      rows = [...rows].sort((a, b) => orders.reduce((d, [c, sign]) => d || sign * cmp(a[c], b[c]), 0));
      const [from, to] = window ?? [0, Infinity];
      maxBlock = Math.max(maxBlock, to - from + 1);
      return { data: rows.slice(from, Math.min(to + 1, from + cap)), error: null };
    };
    const q: QueryLike = {
      eq: (c, v) => (eqs.push([c, v]), q),
      order: (c, o) => (orders.push([c, o?.ascending === false ? -1 : 1]), q),
      range: (from, to) => ((window = [from, to]), q),
      then: (ok, bad) => run().then(ok, bad),
    };
    return q;
  }
  const client: BackendClientLike = {
    from: (table) => ({
      select: () => {
        calls.push(`from:${table}`);
        return query(table);
      },
      insert: (values) => {
        calls.push(`insert:${table}`);
        inserts.push({ table, values });
        const run = async () => {
          if (opts.failInsert) return { data: null, error: { code: opts.failInsert.code, message: 'denied' } };
          (tables[table] ??= []).push({ ...values });
          return { data: null, error: null };
        };
        const q: QueryLike = {
          eq: () => q,
          order: () => q,
          range: () => q,
          then: (ok, bad) => run().then(ok, bad),
        };
        return q;
      },
      update: (values) => {
        calls.push(`update:${table}`);
        return query(table, values);
      },
      delete: () => {
        calls.push(`delete:${table}`);
        return query(table, undefined, true);
      },
    }),
    rpc: async (fn, args) => {
      calls.push(`rpc:${fn}`);
      rpcArgs.push({ fn, args });
      if (opts.failRpc) return { data: null, error: { message: 'denied' } };
      if (fn === 'correct_classification') {
        const id = args?.p_thread_id;
        const row = tables.reply_classifications.find((r) => r.thread_id === id);
        const patch = { label: args?.p_label, source: 'admin', corrected_by: 'fake-admin', corrected_at: '2026-01-01T00:00:00.000Z' };
        if (row) Object.assign(row, patch);
        else tables.reply_classifications.push({ thread_id: id, confidence: 1, ...patch });
      }
      if (fn === 'chat_usage') return { data: { used: 3, limit: 30 }, error: null };
      if (fn === 'chat_usage_admin') return { data: { messages_today: 5, users_today: 2, input_tokens_30d: 1200, output_tokens_30d: 340 }, error: null };
      return { data: null, error: null };
    },
  };
  return { client, calls, rpcArgs, inserts, updates, deletes, tables, maxBlock: () => maxBlock };
}
