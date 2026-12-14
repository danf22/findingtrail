import { dependabotBumps, dependabotEcosystem, parseToolComment, toolById, type ParsedFinding } from '@findingtrail/domain';
import type { Ctx, Reply } from '../context';
import { reply } from '../context';
import type { GithubClient } from '../github/client';
import { dependabotAdvisoryFinding } from '../sync/advisories';
import { loadSyncConfig } from '../sync/config';
import { listAll, ok, upsertBatches } from '../sync/db';
import { getPull } from '../sync/ingest';
import type { SyncEnv } from '../sync/config';

type Rec = Record<string, unknown>;
/**
 * Tools whose stored threads can be parsed again. Aikido AutoFix threads are left alone (their severity can come from
 * the PR body, which is not stored); every other Aikido thread is parsed from its stored first comment. AWS Continuum threads are parsed from the stored
 * root comment, which holds the PR description.
 */
export const REPARSE_TOOLS = ['aikido', 'sonarqube', 'snyk', 'dependabot', 'wiz', 'continuum'] as const;
const PAGE = 200;
const GUARD_MS = 15_000;

export interface ReparseInput {
  tools?: unknown;
  /** Resume point from a previous `partial` answer. */
  next?: unknown;
}
interface Cursor {
  tool: string;
  offset: number;
}
const isCursor = (v: unknown): v is Cursor =>
  typeof v === 'object' && v !== null && typeof (v as Cursor).tool === 'string' && Number.isInteger((v as Cursor).offset) && (v as Cursor).offset >= 0;

/**
 * Recomputes `finding_type` and `severity` of stored threads after a parser change. Aikido, SonarQube, Snyk and Wiz are
 * parsed again from the stored first scanner comment; Dependabot reads the PR body from GitHub and looks up the
 * advisories the bumps fix. Pages through threads by id and stops with `partial` and a `next` cursor near the deadline.
 * Invoked directly (IAM), never through the function URL.
 */
export async function reparseThreads(ctx: Ctx, input: ReparseInput, deadline: number): Promise<Reply> {
  const tools = input.tools === undefined ? [...REPARSE_TOOLS] : input.tools;
  if (!Array.isArray(tools) || !tools.length || !tools.every((t) => (REPARSE_TOOLS as readonly string[]).includes(t as string))) {
    return reply(400, { error: 'invalid_request' });
  }
  if (input.next !== undefined && (!isCursor(input.next) || !tools.includes(input.next.tool))) return reply(400, { error: 'invalid_request' });
  const guard = () => {
    if (ctx.now() > deadline - GUARD_MS) throw new Error('time_budget');
  };
  const cfg = await loadSyncConfig(ctx);
  const repos = new Map((await listAll(ctx.service, 'repos', ['full_name'])).map((r) => [String(r.full_name), r]));
  const envs = new Map<string, SyncEnv | null>();
  const envOf = (repo: string): SyncEnv | null => {
    if (!envs.has(repo)) {
      const id = Number(repos.get(repo)?.installation_id);
      envs.set(repo, Number.isInteger(id) && id > 0 ? { ...cfg, gh: ctx.installationClient(id), guard } : null);
    }
    return envs.get(repo)!;
  };
  const installed = [...repos.values()].map((r) => Number(r.installation_id)).find((id) => Number.isInteger(id) && id > 0);
  let shared: GithubClient | null = null;
  const anyClient = (): GithubClient | null => (installed ? (shared ??= ctx.installationClient(installed)) : null);
  const stats = { checked: 0, changed: 0, skipped: 0 };
  const start = isCursor(input.next) ? tools.indexOf(input.next.tool) : 0;
  let cursor: Cursor | null = null;
  // Changes of the current page not yet written; on `time_budget` they are written and the cursor points just past them.
  let pending: Rec[] = [];
  try {
    for (let ti = start; ti < tools.length; ti++) {
      const tool = tools[ti] as string;
      const rules = toolById(cfg.tools, tool)?.rules;
      for (let offset = ti === start && isCursor(input.next) ? input.next.offset : 0; ; offset += PAGE) {
        cursor = { tool, offset };
        guard();
        const page = (await ok(ctx.service.from('threads').select('*').eq('tool', tool).order('id').range(offset, offset + PAGE - 1))) ?? [];
        pending = [];
        const byPull = new Map<string, ParsedFinding | null>();
        for (const [i, t] of page.entries()) {
          cursor = { tool, offset: offset + i };
          guard();
          stats.checked++;
          let finding: ParsedFinding | null = null;
          if (tool === 'dependabot') {
            const repo = String(t.repo);
            const key = `${repo}#${String(t.pr_number)}`;
            if (!byPull.has(key)) {
              const env = envOf(repo);
              const pull = env ? await getPull(env, repo, Number(t.pr_number)) : null;
              // A deleted or now-private repository answers 404: fall back to the stored PR title (no body, no branch).
              const stored = pull ? null : (await ok(ctx.service.from('pull_requests').select('*').eq('repo', repo).eq('number', Number(t.pr_number))))?.[0];
              const bumps = pull ? dependabotBumps(pull.title, pull.body) : dependabotBumps(typeof stored?.title === 'string' ? stored.title : null, null);
              // Advisory data is public, so any installation's client can read it.
              const gh = env?.gh ?? anyClient();
              byPull.set(
                key,
                gh && bumps.length
                  ? await dependabotAdvisoryFinding(gh, bumps, pull ? dependabotEcosystem(pull.head?.ref) : null, guard, (e) => ctx.log({ ...e, repo, pr: t.pr_number }))
                  : null,
              );
            }
            finding = byPull.get(key) ?? null;
          } else {
            const comments = (await ok(ctx.service.from('comments').select('*').eq('thread_id', String(t.id)))) ?? [];
            const sorted = [...comments].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || Number(a.github_id) - Number(b.github_id));
            const first = sorted.find((c) => c.role === 'aikido') ?? sorted[0];
            if (first) finding = parseToolComment(tool, String(first.body ?? ''), rules, (t.path as string | null) ?? null);
            // The stored severity of an AutoFix thread may come from the PR title or body, which are not available here.
            if (tool === 'aikido' && finding?.type === 'autofix') finding = null;
          }
          if (!finding) {
            stats.skipped++;
            continue;
          }
          if (finding.type !== t.finding_type || finding.severity !== t.severity) pending.push({ ...t, finding_type: finding.type, severity: finding.severity });
        }
        if (pending.length) await upsertBatches(ctx.service, 'threads', pending, 'id');
        stats.changed += pending.length;
        pending = [];
        if (page.length < PAGE) break;
      }
    }
  } catch (e) {
    const timeBudget = e instanceof Error && e.message === 'time_budget';
    // Any other failure is turned into a resumable answer too, e.g. a transient network error ("fetch failed") while
    // reading a pull request: the work done so far is saved and the caller continues from the same cursor.
    const code = timeBudget ? null : e instanceof Error ? e.message.split(' ')[0] : 'unknown';
    if (pending.length) await upsertBatches(ctx.service, 'threads', pending, 'id');
    stats.changed += pending.length;
    ctx.log({ event: 'reparse_partial', ...stats, next: cursor, ...(code ? { code } : {}) });
    return reply(200, { status: 'partial', ...stats, next: cursor, ...(code ? { error: code } : {}) });
  }
  ctx.log({ event: 'reparse_done', ...stats });
  return reply(200, { status: 'ok', ...stats, next: null });
}
