type Rec = Record<string, unknown>;
export interface DbResult<T = unknown> {
  data: T | null;
  error: unknown;
}
/** Awaitable query that can be narrowed with `eq`. */
export interface DbQuery<T = Rec[]> extends PromiseLike<DbResult<T>> {
  eq(column: string, value: string | number | boolean): DbQuery<T>;
  order(column: string, opts?: { ascending?: boolean }): DbQuery<T>;
  gt(column: string, value: string | number): DbQuery<T>;
  limit(count: number): DbQuery<T>;
  /** Inclusive row window, like PostgREST `range`. */
  range(from: number, to: number): DbQuery<T>;
}
/** The subset of the backend client the Lambda uses; tests inject an in-memory fake. */
export interface Db {
  from(table: string): {
    select(columns: string): DbQuery;
    insert(rows: Rec | Rec[]): DbQuery<null>;
    upsert(rows: Rec | Rec[], opts: { onConflict: string }): DbQuery<null>;
    update(values: Rec): DbQuery<null>;
    delete(): DbQuery<null>;
  };
  rpc(fn: string, args?: Rec): PromiseLike<DbResult>;
}

/** `service_role` client: SigV4 signature from the Lambda role, no key. Bypasses RLS: server-side only. */
export async function serviceDb(url: string): Promise<Db> {
  const [{ createClient }, { fromNodeProviderChain }] = await Promise.all([
    import('@aws-amplifygen3/backend-client-js'),
    import('@aws-sdk/credential-providers'),
  ]);
  return createClient(url, { awsCredentialsProvider: fromNodeProviderChain() }) as unknown as Db;
}

/** Client acting as the signed-in user (their token), so RLS and `whoami` apply. */
export async function userDb(url: string, key: string, token: string): Promise<Db> {
  const { createClient } = await import('@aws-amplifygen3/backend-client-js');
  return createClient(url, key, { webTokenProvider: () => token }) as unknown as Db;
}
