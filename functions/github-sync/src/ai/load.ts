import {
  clampMaxTokens,
  mapClassification,
  mapComment,
  mapPullRequest,
  mapThread,
  resolveModelId,
  type RowComment,
  type ThreadRow,
} from '@findingtrail/domain';
import type { Ctx } from '../context';
import { listAll, ok } from '../sync/db';
export interface AiConfig {
  modelId: string;
  maxTokens: number;
  demoMode: boolean;
  scheduleEnabled: boolean;
}
export interface StoredClassification {
  source: string;
  hash: string | null;
}
export interface LoadedRows {
  rows: ThreadRow[];
  /** Existing classification rows by thread id, for change detection. */
  stored: Map<string, StoredClassification>;
}
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
/** Model id and token budget come from app_config but only allow-listed ids are used. */
export async function loadConfig(ctx: Ctx): Promise<AiConfig> {
  const r = ((await ok(ctx.service.from('app_config').select('*').eq('id', 'singleton'))) ?? [])[0] ?? {};
  return {
    modelId: resolveModelId(r.ai_model_id),
    maxTokens: clampMaxTokens(r.ai_max_tokens),
    demoMode: r.demo_mode === true,
    scheduleEnabled: r.ai_schedule_enabled === true,
  };
}
const byCreated = (a: RowComment, b: RowComment) => a.createdAt.localeCompare(b.createdAt) || a.githubId - b.githubId;
/** Same rows the UI builds, with `source='demo'` repos hidden unless demo mode is on. */
export async function loadRows(ctx: Ctx, config: AiConfig): Promise<LoadedRows> {
  const [threads, prs, comments, classes, repos] = await Promise.all([
    listAll(ctx.service, 'threads', ['id']),
    listAll(ctx.service, 'pull_requests', ['repo', 'number']),
    listAll(ctx.service, 'comments', ['github_id']),
    listAll(ctx.service, 'reply_classifications', ['thread_id']),
    listAll(ctx.service, 'repos', ['full_name']),
  ]);
  const hidden = config.demoMode ? new Set<string>() : new Set(repos.filter((r) => r.source === 'demo').map((r) => str(r.full_name)));
  const prMap = new Map(prs.map(mapPullRequest).map((p) => [`${p.repo}#${p.number}`, p]));
  const byThread = new Map<string, RowComment[]>();
  for (const c of comments) {
    const id = str(c.thread_id);
    const list = byThread.get(id) ?? [];
    list.push(mapComment(c));
    byThread.set(id, list);
  }
  const stored = new Map<string, StoredClassification>();
  const labels = new Map<string, ReturnType<typeof mapClassification>>();
  for (const c of classes) {
    const id = str(c.thread_id);
    stored.set(id, { source: str(c.source), hash: typeof c.input_hash === 'string' ? c.input_hash : null });
    labels.set(id, mapClassification(c));
  }
  const rows = threads
    .map(mapThread)
    .filter((t) => !hidden.has(t.repo))
    .map((thread): ThreadRow => ({
      thread,
      pr: prMap.get(`${thread.repo}#${thread.prNumber}`) ?? null,
      comments: (byThread.get(thread.id) ?? []).sort(byCreated),
      classification: labels.get(thread.id) ?? null,
    }))
    .sort((a, b) => b.thread.createdAt.localeCompare(a.thread.createdAt) || a.thread.id.localeCompare(b.thread.id));
  return { rows, stored };
}
