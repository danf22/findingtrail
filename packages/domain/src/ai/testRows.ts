import type { ThreadRow } from '../query/types';

let n = 0;
/** Small hand-built rows for tests. Times are hours after 2026-01-01T00:00Z. */
export function row(o: {
  tool?: string;
  author?: string;
  severity?: ThreadRow['thread']['severity'];
  resolved?: boolean;
  replyH?: number;
  resolvedH?: number;
  responders?: string[];
  /** Authors of comments stored as other_bot (machine users). They are never developer replies. */
  otherBots?: string[];
  scanner?: string;
  reply?: string;
  kind?: 'inline' | 'conversation' | 'pull_request';
  prState?: 'open' | 'merged' | 'closed';
  /** github_id of the first comment (default: derived from the row counter). */
  rootId?: number;
  findingType?: string;
}): ThreadRow {
  const at = (h: number) => new Date(Date.UTC(2026, 0, 1) + h * 3_600_000).toISOString();
  const id = `r/x#${++n}:t`;
  const responders = o.responders ?? (o.replyH !== undefined ? ['dev1'] : []);
  return {
    thread: {
      id,
      repo: 'r/x',
      prNumber: n,
      kind: o.kind ?? 'inline',
      tool: o.tool ?? 'aikido',
      path: null,
      line: null,
      findingType: o.findingType ?? 'sql_injection',
      severity: o.severity ?? 'high',
      resolved: o.resolved ?? false,
      resolvedBy: o.resolved ? 'someone' : null,
      resolvedByKind: o.resolved ? (o.tool === 'snyk' ? 'person' : 'aikido') : null,
      outdated: false,
      firstDevReplyAt: o.replyH !== undefined ? at(o.replyH) : null,
      resolvedAt: o.resolved ? at(o.resolvedH ?? 10) : null,
      createdAt: at(0),
    },
    pr: {
      repo: 'r/x',
      number: n,
      title: 't',
      author: o.author ?? 'ana',
      state: o.prState ?? 'open',
      url: '',
      createdAt: at(0),
      mergedAt: null,
      closedAt: null,
      mergedWithOpenFinding: false,
    },
    comments: [
      { githubId: o.rootId ?? n * 10, author: 'bot[bot]', role: 'aikido', body: o.scanner ?? 'finding body', createdAt: at(0), deleted: false, url: '' },
      ...responders.map((a, i) => ({
        githubId: n * 10 + i + 1,
        author: a,
        role: 'dev' as const,
        body: o.reply ?? 'we will fix it',
        createdAt: at(o.replyH ?? 1),
        deleted: false,
        url: '',
      })),
      ...(o.otherBots ?? []).map((a, i) => ({
        githubId: n * 10 + 5 + i,
        author: a,
        role: 'other_bot' as const,
        body: 'automated reply',
        createdAt: at(1),
        deleted: false,
        url: '',
      })),
    ],
  };
}
