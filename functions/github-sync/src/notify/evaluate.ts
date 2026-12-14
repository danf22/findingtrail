import { NON_FINDING_TYPES } from '@findingtrail/domain';
import type { Ctx } from '../context';
import { ok } from '../sync/db';
import type { FindingItem, SlackRule } from './message';
type Rec = Record<string, unknown>;
const PAGE = 1000;
const HOUR_MS = 3_600_000;
/** Evaluation stops when less than this remains before the Lambda deadline. */
const EVAL_MIN_REMAINING_MS = 5000;
export interface SlackConfig {
  enabled: boolean;
  enabledAt: number | null;
  ruleNewFinding: boolean;
  minSeverity: 'critical' | 'high';
  ruleMergedOpen: boolean;
  ruleNoReply: boolean;
  noReplyHours: number;
}
export interface Candidate {
  item: FindingItem;
  createdAt: number;
}
const time = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isNaN(n) ? null : n;
};
export async function loadSlackConfig(ctx: Ctx): Promise<SlackConfig | null> {
  const row = ((await ok(ctx.service.from('app_config').select('*').eq('id', 'singleton'))) ?? [])[0];
  if (!row) return null;
  const hours = Number(row.slack_no_reply_hours);
  return {
    enabled: row.slack_enabled === true,
    enabledAt: time(row.slack_enabled_at),
    ruleNewFinding: row.slack_rule_new_finding !== false,
    minSeverity: row.slack_min_severity === 'critical' ? 'critical' : 'high',
    ruleMergedOpen: row.slack_rule_merged_open !== false,
    ruleNoReply: row.slack_rule_no_reply !== false,
    noReplyHours: Number.isFinite(hours) && hours >= 1 && hours <= 720 ? hours : 48,
  };
}
async function pages(read: (from: number, to: number) => PromiseLike<{ data: Rec[] | null; error: unknown }>): Promise<Rec[]>;
async function pages(read: (from: number, to: number) => PromiseLike<{ data: Rec[] | null; error: unknown }>, stop: () => boolean): Promise<Rec[] | null>;
async function pages(read: (from: number, to: number) => PromiseLike<{ data: Rec[] | null; error: unknown }>, stop?: () => boolean): Promise<Rec[] | null> {
  const out: Rec[] = [];
  for (let from = 0; ; from += PAGE) {
    if (stop?.()) return null;
    const rows = (await ok(read(from, from + PAGE - 1))) ?? [];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}
/** Keys `thread_id|rule` of every notification already recorded (sent or summarized). */
async function sentKeys(ctx: Ctx): Promise<Set<string>> {
  const rows = await pages((a, b) => ctx.service.from('slack_notifications_sent').select('thread_id,rule').order('thread_id').order('rule').range(a, b));
  return new Set(rows.map((r) => `${String(r.thread_id)}|${String(r.rule)}`));
}
async function openThreads(ctx: Ctx, severity: 'critical' | 'high'): Promise<Rec[]> {
  return pages((a, b) =>
    ctx.service.from('threads').select('id,repo,pr_number,tool,finding_type,severity,created_at,first_dev_reply_at').eq('resolved', false).eq('severity', severity).order('id').range(a, b),
  );
}
/**
 * Threads that match a rule now and have not been notified for it. Uses current values on every run; the dedupe rows
 * keep each rule to one message. Rules A and C only look at threads created after the switch went on; rule B only at
 * pull requests merged after that.
 */
export async function evaluateRules(ctx: Ctx, cfg: SlackConfig, deadline = Infinity): Promise<{ candidates: Candidate[]; timedOut: boolean }> {
  if (!cfg.enabled || cfg.enabledAt === null || !(cfg.ruleNewFinding || cfg.ruleMergedOpen || cfg.ruleNoReply)) return { candidates: [], timedOut: false };
  const enabledAt = cfg.enabledAt;
  const now = ctx.now();
  const sent = await sentKeys(ctx);
  const threads = [...(await openThreads(ctx, 'critical')), ...(await openThreads(ctx, 'high'))];
  const outOfTime = () => deadline - ctx.now() < EVAL_MIN_REMAINING_MS;
  let merged: Map<string, number | null> | null = null;
  if (cfg.ruleMergedOpen) {
    const prs = await pages((a, b) => ctx.service.from('pull_requests').select('repo,number,merged_at').order('repo').order('number').range(a, b), outOfTime);
    if (!prs) return { candidates: [], timedOut: true };
    merged = new Map(prs.map((r) => [`${String(r.repo)}#${Number(r.number)}`, time(r.merged_at)]));
  }
  const candidates: Candidate[] = [];
  let timedOut = false;
  for (const t of threads) {
    if (outOfTime()) {
      timedOut = true;
      break;
    }
    const type = typeof t.finding_type === 'string' ? t.finding_type : null;
    if (!type || (NON_FINDING_TYPES as readonly string[]).includes(type)) continue;
    const id = String(t.id);
    const severity = String(t.severity);
    const createdAt = time(t.created_at);
    const fresh = createdAt !== null && createdAt >= enabledAt;
    const rules: SlackRule[] = [];
    const todo = (rule: SlackRule) => !sent.has(`${id}|${rule}`);
    if (cfg.ruleNewFinding && todo('new_finding') && fresh && (severity === 'critical' || cfg.minSeverity === 'high')) rules.push('new_finding');
    if (merged && todo('merged_open')) {
      const at = merged.get(`${String(t.repo)}#${Number(t.pr_number)}`) ?? null;
      if (at !== null && at >= enabledAt) rules.push('merged_open');
    }
    if (cfg.ruleNoReply && todo('no_reply') && fresh && severity === 'critical' && !t.first_dev_reply_at && now - (createdAt as number) >= cfg.noReplyHours * HOUR_MS) rules.push('no_reply');
    if (!rules.length) continue;
    candidates.push({ createdAt: createdAt ?? 0, item: { threadId: id, tool: String(t.tool ?? ''), repo: String(t.repo), prNumber: Number(t.pr_number), severity, findingType: type, rules } });
  }
  candidates.sort((a, b) => Number(b.item.severity === 'critical') - Number(a.item.severity === 'critical') || a.createdAt - b.createdAt);
  return { candidates, timedOut };
}
/** Records notified rules so they never fire again. Idempotent. */
export async function recordSent(ctx: Ctx, items: FindingItem[], outcome: 'sent' | 'summarized'): Promise<void> {
  const rows = items.flatMap((i) => i.rules.map((rule) => ({ thread_id: i.threadId, rule, outcome })));
  if (rows.length) await ok(ctx.service.from('slack_notifications_sent').upsert(rows, { onConflict: 'thread_id,rule' }));
}
