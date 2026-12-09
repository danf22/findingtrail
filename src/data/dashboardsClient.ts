import { MAX_DASHBOARDS_PER_USER, parseDashboardDraft, parseDashboardSpec, type DashboardDraft, type DashboardSpec } from '@findingtrail/domain';
import type { BackendClientLike } from './postgrestSource';
import { isExpiredSessionError, notifySessionExpired } from './sessionExpired';
import type { DashboardsApi, SavedDashboard } from './types';
type Rec = Record<string, unknown>;
const LOAD_ERROR = 'Could not load dashboards.';
const SAVE_ERROR = 'Could not save the dashboard.';
const LIMIT_ERROR = `You reached the limit of ${MAX_DASHBOARDS_PER_USER} dashboards. Delete one first.`;
const PERMISSION_ERROR = 'You do not have permission to do that.';
const STAND_IN = { title: 'Dashboard', spec: { version: 1, widgets: [{ id: 'age', type: 'backlog_age' }] } };
const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d);
/** Maps a database row; null when the stored spec no longer passes the parser (such rows are dropped, never rendered). */
function mapDashboard(r: Rec, userId: string | null): SavedDashboard | null {
  const spec = parseDashboardSpec(r.spec);
  if (!spec.ok || typeof r.id !== 'string' || typeof r.title !== 'string') return null;
  const ownerId = str(r.owner_id);
  return {
    id: r.id,
    ownerId,
    title: r.title,
    spec: spec.spec,
    published: r.published === true,
    mine: userId !== null && ownerId === userId,
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
    publishedAt: typeof r.published_at === 'string' ? r.published_at : null,
  };
}
/** Never surfaces server text: a limit or permission error maps to a fixed message. */
function writeError(error: unknown): Error {
  if (isExpiredSessionError(error)) notifySessionExpired();
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  if (code === '54000') return new Error(LIMIT_ERROR);
  if (code === '42501') return new Error(PERMISSION_ERROR);
  return new Error(SAVE_ERROR);
}
/** Saved dashboards over PostgREST. RLS and triggers enforce ownership, publishing and the cap; the client validates what it writes and reads. */
export function createDashboardsApi(client: BackendClientLike, getUserId?: () => Promise<string | null>): DashboardsApi {
  const table = () => client.from('dashboards');
  return {
    sample: false,
    async list() {
      const userId = (await getUserId?.()) ?? null;
      const { data, error } = await table().select('*').order('updated_at', { ascending: false }).range(0, 199);
      if (error || !data) {
        if (isExpiredSessionError(error)) notifySessionExpired();
        throw new Error(LOAD_ERROR);
      }
      return data.map((r) => mapDashboard(r, userId)).filter((d): d is SavedDashboard => d !== null);
    },
    async create(draft: DashboardDraft) {
      const parsed = parseDashboardDraft(draft);
      if (!parsed.ok) throw new Error(SAVE_ERROR);
      const userId = await getUserId?.();
      if (!userId) throw new Error(SAVE_ERROR);
      const id = crypto.randomUUID();
      const { error } = await table().insert({ id, owner_id: userId, title: parsed.draft.title, spec: parsed.draft.spec });
      if (error) throw writeError(error);
      const now = new Date().toISOString();
      return { id, ownerId: userId, title: parsed.draft.title, spec: parsed.draft.spec, published: false, mine: true, createdAt: now, updatedAt: now, publishedAt: null };
    },
    async update(id: string, changes: { title?: string; spec?: DashboardSpec }) {
      const values: Rec = {};
      // The draft parser validates title and spec together; a stand-in fills the part that is not being changed.
      const parsed = parseDashboardDraft({ title: changes.title ?? STAND_IN.title, spec: changes.spec ?? STAND_IN.spec });
      if (!parsed.ok) throw new Error(SAVE_ERROR);
      if (changes.title !== undefined) values.title = parsed.draft.title;
      if (changes.spec !== undefined) values.spec = parsed.draft.spec;
      if (Object.keys(values).length === 0) return;
      const { error } = await table().update(values).eq('id', id);
      if (error) throw writeError(error);
    },
    async remove(id: string) {
      const { error } = await table().delete().eq('id', id);
      if (error) throw writeError(error);
    },
    async setPublished(id: string, published: boolean) {
      // Unpublishing goes through an admin-only RPC so an admin can moderate rows they do not own.
      const { error } = published ? await table().update({ published }).eq('id', id) : await client.rpc('unpublish_dashboard', { p_id: id });
      if (error) throw writeError(error);
    },
  };
}
