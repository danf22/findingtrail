import type { Db, DbQuery, DbResult } from '../db';

type Rec = Record<string, unknown>;
const PK: Record<string, string> = { repos: 'full_name', github_installations: 'installation_id', webhook_deliveries: 'delivery_id', ai_runs: 'id', reply_classifications: 'thread_id', slack_notifications_sent: 'thread_id,rule' };
const same = (a: Rec, b: Rec, cols: string) => cols.split(',').every((c) => a[c] === b[c]);

/** In-memory backend with PostgREST-like insert/upsert (merge) semantics for the tables the Lambda writes. */
export function fakeDb(seed: Record<string, Rec[]> = {}, opts: { whoami?: unknown } = {}) {
  const tables: Record<string, Rec[]> = {};
  for (const [k, v] of Object.entries(seed)) tables[k] = v.map((r) => ({ ...r }));
  const writes: string[] = [];
  const rpcCalls: { p_table: string; p_conflict: string; p_rows: string }[] = [];
  const rows = (t: string) => (tables[t] ??= []);

  const cmp = (a: unknown, b: unknown) => (a === b ? 0 : a == null ? -1 : b == null ? 1 : (a as string | number) < (b as string | number) ? -1 : 1);
  function query<T>(run: (eqs: [string, unknown][]) => DbResult<T>): DbQuery<T> {
    const eqs: [string, unknown][] = [];
    const orders: [string, boolean][] = [];
    const gts: [string, string | number][] = [];
    let max: number | null = null;
    let window: [number, number] | null = null;
    const q: DbQuery<T> = {
      eq(c, v) {
        eqs.push([c, v]);
        return q;
      },
      gt(c, v) {
        gts.push([c, v]);
        return q;
      },
      limit(n) {
        max = n;
        return q;
      },
      order(c, o) {
        orders.push([c, o?.ascending !== false]);
        return q;
      },
      range(from, to) {
        window = [from, to];
        return q;
      },
      then: (ok, bad) => {
        const res = run(eqs);
        if (Array.isArray(res.data)) {
          let list = (res.data as Rec[]).filter((r) => gts.every(([c, v]) => cmp(r[c], v) > 0));
          if (orders.length) list = [...list].sort((a, b) => orders.reduce((d, [c, asc]) => d || (asc ? 1 : -1) * cmp(a[c], b[c]), 0));
          if (max !== null) list = list.slice(0, max);
          if (window) list = list.slice(window[0], window[1] + 1);
          res.data = list as unknown as T;
        }
        return Promise.resolve(res).then(ok, bad);
      },
    };
    return q;
  }
  const arr = (r: Rec | Rec[]) => (Array.isArray(r) ? r : [r]);

  const db: Db = {
    from(table) {
      return {
        select: () => query<Rec[]>((eqs) => ({ data: rows(table).filter((r) => eqs.every(([c, v]) => r[c] === v)).map((r) => ({ ...r })), error: null })),
        insert: (input) =>
          query<null>(() => {
            writes.push(`insert:${table}`);
            const pk = PK[table];
            for (const r of arr(input)) {
              if (pk && rows(table).some((x) => same(x, r, pk))) return { data: null, error: { message: 'duplicate' } };
              rows(table).push({ ...r });
            }
            return { data: null, error: null };
          }),
        upsert: (input, o) =>
          query<null>(() => {
            writes.push(`upsert:${table}`);
            for (const r of arr(input)) {
              const hit = rows(table).find((x) => same(x, r, o.onConflict));
              if (hit) Object.assign(hit, r);
              else rows(table).push({ ...r });
            }
            return { data: null, error: null };
          }),
        delete: () =>
          query<null>((eqs) => {
            writes.push(`delete:${table}`);
            tables[table] = rows(table).filter((r) => !eqs.every(([c, v]) => r[c] === v));
            return { data: null, error: null };
          }),
        update: (values) =>
          query<null>((eqs) => {
            writes.push(`update:${table}`);
            for (const r of rows(table)) if (eqs.every(([c, v]) => r[c] === v)) Object.assign(r, values);
            return { data: null, error: null };
          }),
      };
    },
    rpc: async (fn, args) => {
      if (fn === 'whoami') return { data: opts.whoami ?? { is_admin: true }, error: null };
      if (fn === 'service_upsert_b64') {
        // Same merge semantics as upsert, after decoding the base64 JSON array like the SQL function does.
        const a = args as { p_table: string; p_conflict: string; p_rows: string };
        const input = JSON.parse(Buffer.from(a.p_rows, 'base64').toString('utf8')) as Rec[];
        writes.push(`upsert:${a.p_table}`);
        rpcCalls.push(a);
        for (const r of input) {
          const hit = rows(a.p_table).find((x) => same(x, r, a.p_conflict));
          if (hit) Object.assign(hit, r);
          else rows(a.p_table).push({ ...r });
        }
        return { data: input.length, error: null };
      }
      if (fn === 'service_update_b64') {
        const a = args as { p_table: string; p_id: string; p_values: string };
        const values = JSON.parse(Buffer.from(a.p_values, 'base64').toString('utf8')) as Rec;
        writes.push(`update:${a.p_table}`);
        rpcCalls.push({ p_table: a.p_table, p_conflict: 'id', p_rows: a.p_values });
        let n = 0;
        for (const r of rows(a.p_table)) if (r.id === a.p_id) (Object.assign(r, values), n++);
        return { data: n, error: null };
      }
      return { data: null, error: { message: 'unknown' } };
    },
  };
  return { db, tables, writes, rows, rpcCalls };
}
