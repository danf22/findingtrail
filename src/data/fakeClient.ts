import type { DemoDataset } from '@aikido-insights/domain';
import type { AmplifyClientLike } from './amplifySource';
type Rec = Record<string, unknown>;
/** Cliente Amplify simulado que sirve un dataset en el formato del esquema (resolvedState, githubId string). */
export function fakeAmplifyClient(
  ds: DemoDataset,
  opts: { pageSize?: number; failList?: boolean; exportCsv?: AmplifyClientLike['queries']['exportCsv'] } = {},
): AmplifyClientLike {
  const pageSize = opts.pageSize ?? 7;
  const threads: Rec[] = ds.threads.map((t) => ({ ...t, resolvedState: t.resolved ? 'resuelto' : 'abierto' }));
  const prs: Rec[] = ds.pullRequests.map((p) => ({ ...p, id: `${p.repo}#${p.number}` }));
  const comments: Rec[] = ds.comments.map((c) => ({ ...c, id: String(c.githubId), githubId: String(c.githubId) }));
  const list = (items: Rec[]) => async (a?: { limit?: number; nextToken?: string | null }) => {
    if (opts.failList) throw new Error('boom');
    const start = a?.nextToken ? Number(a.nextToken) : 0;
    const end = start + pageSize;
    return { data: items.slice(start, end), nextToken: end < items.length ? String(end) : null };
  };
  const get = (items: Rec[]) => async ({ id }: { id: string }) => ({ data: items.find((i) => i.id === id) ?? null });
  return {
    models: {
      Thread: { list: list(threads), get: get(threads) },
      PullRequest: { list: list(prs), get: get(prs) },
      Comment: {
        list: list(comments),
        listCommentByThreadIdAndCreatedAt: async ({ threadId }) =>
          list(comments.filter((c) => c.threadId === threadId))(),
      },
      MetricsSnapshot: { list: list([]) },
      AppConfig: { get: async () => ({ data: { id: 'singleton', demoMode: true } }) },
    },
    queries: {
      exportCsv:
        opts.exportCsv ??
        (async () => ({ data: JSON.stringify({ url: 'https://example.invalid/x.csv', expiresInSeconds: 300, rows: 0 }) })),
    },
  };
}
