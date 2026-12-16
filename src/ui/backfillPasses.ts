import type { AdminApi, RepoSetting } from '../data/types';

/** Backfill passes per click. Each pass reads one time slice of every repository that is still pending. */
export const MAX_IMPORT_PASSES = 8;

export interface BackfillPassesResult {
  status: 'ok' | 'partial';
  /** Repositories the last pass left unfinished. */
  remaining: string[];
  /** Passes made in this click. The count restarts at every click. */
  passes: number;
  /** True when a pass left every repository where it was, so the loop stopped instead of repeating it. */
  stalled: boolean;
}

/** Date of a checkpoint for display, for example "Nov 3, 2026". */
export const formatCursorDate = (iso: string): string => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : iso;
};

/** Sorted state and checkpoint of the given repositories: it changes whenever a pass moves any of them. */
export const progressSignature = (repos: RepoSetting[], names: string[]): string =>
  repos
    .filter((r) => names.includes(r.fullName))
    .map((r) => `${r.fullName}:${r.syncState ?? ''}:${r.cursor ?? ''}`)
    .sort()
    .join('|');

/**
 * Runs the backfill up to MAX_IMPORT_PASSES times, the way the classify step loops. It stops when a pass finishes
 * every repository, when a pass moves no repository (state and checkpoint unchanged), or at the cap. The next pass
 * only names the repositories the last one left.
 */
export async function runBackfillPasses(api: AdminApi, names: string[], onPass?: (n: number) => void): Promise<BackfillPassesResult> {
  const read = async (): Promise<string | null> => {
    try {
      return progressSignature(await api.listRepoSettings(), names);
    } catch {
      // Without a readable list the loop still stops at the cap.
      return null;
    }
  };
  let before = await read();
  let pending = names;
  let last: BackfillPassesResult = { status: 'partial', remaining: names, passes: 0, stalled: false };
  for (let n = 1; n <= MAX_IMPORT_PASSES; n++) {
    onPass?.(n);
    const r = await api.startBackfill(pending);
    last = { status: r.status, remaining: r.remaining, passes: n, stalled: false };
    if (r.status === 'ok') break;
    if (r.remaining.length > 0) pending = r.remaining;
    const after = await read();
    if (before !== null && after !== null && after === before) {
      last = { ...last, stalled: true };
      break;
    }
    before = after;
  }
  return last;
}
