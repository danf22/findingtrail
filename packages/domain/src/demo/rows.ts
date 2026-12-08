import type { ThreadRow } from '../query/types';
import type { DemoDataset } from './generate';
/** Joins threads, PRs and comments of the demo dataset into rows, most recent first. */
export function datasetToRows(ds: DemoDataset): ThreadRow[] {
  const prs = new Map(ds.pullRequests.map((p) => [`${p.repo}#${p.number}`, p]));
  const comments = new Map<string, ThreadRow['comments']>();
  for (const c of ds.comments) {
    const list = comments.get(c.threadId) ?? [];
    list.push({
      githubId: c.githubId,
      author: c.author,
      role: c.role,
      body: c.body,
      createdAt: c.createdAt,
      deleted: c.deleted,
      url: c.url,
    });
    comments.set(c.threadId, list);
  }
  return ds.threads
    .map((thread) => {
      const pr = prs.get(`${thread.repo}#${thread.prNumber}`);
      return {
        thread: { ...thread, kind: thread.kind },
        pr: pr ? { ...pr } : null,
        comments: (comments.get(thread.id) ?? []).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
      };
    })
    .sort((a, b) => b.thread.createdAt.localeCompare(a.thread.createdAt) || a.thread.id.localeCompare(b.thread.id));
}
