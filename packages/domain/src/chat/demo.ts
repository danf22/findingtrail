import type { ThreadRow } from '../query/types';
import { runTool } from './execute';
import { STARTER_QUESTIONS } from './suggestions';

export interface DemoChatReply {
  /** Tool names "called", in order, so the UI can show the same status text as the live assistant. */
  tools: string[];
  /** Markdown answer with in-app links. */
  answer: string;
  followUps: string[];
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = Record<string, any>;

const pct = (n: unknown) => (typeof n === 'number' ? `${n}%` : 'n/a');
const hrs = (n: unknown) => (typeof n === 'number' ? `${n} h` : 'n/a');
const entries = (o: unknown): [string, number][] =>
  Object.entries((o ?? {}) as Record<string, number>).filter(([, v]) => typeof v === 'number');
const list = (o: unknown) => entries(o).map(([k, v]) => `${k}: ${v}`).join(', ') || 'none';

const SAMPLE_FALLBACK = [
  'This is sample mode, so I can only answer a fixed set of questions from the demo data. Try one of these:',
  '',
  ...STARTER_QUESTIONS.slice(0, 6).map((q) => `- ${q}`),
  '',
  'Connect the app to its backend to ask anything in your own words.',
].join('\n');

/**
 * Deterministic stand-in for the assistant in demo mode. It matches the starter questions and a few keywords,
 * runs the same tool executor as the live assistant on the demo rows and writes a templated English answer.
 * No model is called.
 */
export function demoChatReply(text: string, rows: ThreadRow[], now: Date): DemoChatReply {
  const q = text.toLowerCase();
  const tools: string[] = [];
  const call = (name: string, input: Record<string, unknown> = {}): Json => {
    tools.push(name);
    const out = runTool(name, input, { rows, insightsRun: null, now });
    return out.ok ? (JSON.parse(out.text) as Json) : {};
  };
  const reply = (answer: string, followUps: string[] = []): DemoChatReply => ({ tools, answer, followUps: followUps.slice(0, 3) });
  const has = (...words: string[]) => words.some((w) => q.includes(w));

  if (has('connect') && has('github')) {
    const help = call('get_app_help', { topic: 'connect_github' });
    return reply(`**${help.title}**\n\n${help.text}\n\nDemo mode cannot connect to GitHub.`, ['What does FindingTrail do?', 'Which repositories carry the most open risk?']);
  }
  if (has('critical') && has('merged', 'unresolved')) {
    const r = call('search_threads', { filters: { severity: 'critical', resolved: false, mergedWithOpenFinding: true }, limit: 5, sort: 'oldest' });
    const lines = ((r.threads ?? []) as Json[]).map((t) => `- [${t.repo}#${t.pr}](${t.link}) ${t.type} (${t.tool})`);
    return reply(
      `${r.total} critical findings were merged while still open. [Open them in the explorer](${r.link}).${lines.length ? `\n\nOldest first:\n${lines.join('\n')}` : ''}`,
      ['What does our backlog look like by severity and age?', 'Which repositories carry the most open risk?'],
    );
  }
  if (has('audit', 'soc 2', 'soc2', 'iso 27001', 'evidence')) {
    const m = call('get_metrics_summary');
    const help = call('get_app_help', { topic: 'export' });
    return reply(
      `For an auditor, the [Metrics page](${m.link}) shows ${m.totalFindings} findings, ${pct(m.withDevReply?.pct)} with a developer reply and ${pct(m.resolved?.pct)} resolved, with a median first reply of ${hrs(m.medianFirstReplyHours)} and a median resolution of ${hrs(m.medianResolutionHours)}.\n\n${help.text}`,
      ['Give me an executive summary of our security findings posture.'],
    );
  }
  if (has('backlog', 'oldest', 'age')) {
    const m = call('get_metrics_summary');
    const oldest = ((m.openWithoutReply?.oldest ?? []) as Json[]).slice(0, 3).map((t) => `- [${t.repo}#${t.pr}](${t.link}) ${t.severity} ${t.type}`);
    return reply(
      `${m.openWithoutReply?.count} findings have no developer reply yet ([list](${m.openWithoutReply?.link})). All findings by severity: ${list(m.bySeverity)}.${oldest.length ? `\n\nOldest without a reply:\n${oldest.join('\n')}` : ''}`,
      ['Which critical findings were merged and are still unresolved?', 'Which repositories carry the most open risk?'],
    );
  }
  if (has('autofix', 'auto-fix', 'accept')) {
    const a = call('get_tool_aggregates');
    const lines = ((a.tools ?? []) as Json[]).map((t) => `- ${t.tool}: ${t.replyClassification?.fixed ?? 0} of ${t.classifiedThreads} classified replies say fixed`);
    return reply(`Developer replies marked as fixed, per scanner:\n${lines.join('\n')}\n\nThe [Insights page](${a.link}) has the full assessment per tool.`, ['Which scanner is the noisiest?']);
  }
  if (has('noisy', 'noise', 'false positive', 'scanner')) {
    const a = call('get_tool_aggregates');
    const tools_ = ((a.tools ?? []) as Json[]).slice().sort((x, y) => (y.falsePositiveRatePct ?? -1) - (x.falsePositiveRatePct ?? -1));
    const lines = tools_.map((t) => `- ${t.tool}: ${t.threads} threads, false-positive rate ${pct(t.falsePositiveRatePct)} over ${t.classifiedThreads} classified replies`);
    return reply(`Scanners ranked by false-positive rate:\n${lines.join('\n')}\n\nSee the [Insights page](${a.link}).`, ['How often do developers accept AutoFix suggestions?']);
  }
  if (has('response', 'resolution', 'slowest', 'team', 'developer', 'engineer')) {
    const m = call('get_metrics_summary');
    const d = call('get_developer_tracking', { limit: 5, sort: 'medianFirstReplyMs', dir: 'desc' });
    const lines = ((d.developers ?? []) as Json[]).map((x) => `- ${x.login}: first reply ${hrs(x.medianFirstReplyHours)}, resolution ${hrs(x.medianResolutionHours)}, ${x.openTotal} open`);
    return reply(
      `Median first reply is ${hrs(m.medianFirstReplyHours)} and median resolution is ${hrs(m.medianResolutionHours)}. Slowest to reply:\n${lines.join('\n')}\n\nSee the [Developers page](${d.link}).`,
      ['Which repositories carry the most open risk?'],
    );
  }
  if (has('repo', 'risk')) {
    const m = call('get_metrics_summary');
    const lines = ((m.topReposByOpenThreads ?? []) as Json[]).map((r) => `- ${r.repo}: ${r.openThreads} open threads`);
    return reply(`Repositories with the most open threads:\n${lines.join('\n')}\n\nSee the [Metrics page](${m.link}).`, ['Is the number of findings going up or down over time?']);
  }
  if (has('trend', 'going up', 'over time')) {
    const m = call('get_metrics_summary');
    const weeks = ((m.weeklyTrend ?? []) as Json[]).slice(-6);
    const lines = weeks.map((w) => `- ${w.week}: ${w.count}`);
    return reply(`New findings per week (latest weeks):\n${lines.join('\n')}\n\nSee the [Metrics page](${m.link}).`, ['Give me an executive summary of our security findings posture.']);
  }
  if (has('executive', 'summary', 'posture', 'overview')) {
    const m = call('get_metrics_summary');
    return reply(
      `There are ${m.totalFindings} findings. ${pct(m.withDevReply?.pct)} have a developer reply and ${pct(m.resolved?.pct)} of resolvable ones are resolved. Median first reply is ${hrs(m.medianFirstReplyHours)} and median resolution is ${hrs(m.medianResolutionHours)}. By severity: ${list(m.bySeverity)}. ${m.mergedWithOpenFinding?.openThreads} open threads sit in merged pull requests ([list](${m.mergedWithOpenFinding?.link})).\n\nFull numbers on the [Metrics page](${m.link}).`,
      ['Which critical findings were merged and are still unresolved?', 'What does our backlog look like by severity and age?'],
    );
  }
  if (has('where', 'how do i', 'how to', 'navigate', 'filter', 'export', 'theme', 'admin', 'page', 'what does')) {
    const help = call('get_app_help', { topic: 'overview' });
    return reply(`**${help.title}**\n\n${help.text}`, ['How do I connect GitHub?', 'Give me an executive summary of our security findings posture.']);
  }
  return reply(SAMPLE_FALLBACK, STARTER_QUESTIONS.slice(0, 3) as string[]);
}
