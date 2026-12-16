import type { ThreadRow } from '../query/types';
import { buildDevTracking, buildToolAggregates, type DevTrackingRow } from './aggregates';
import { REPLY_LABELS, type Effectiveness, type InsightsReport, type InsightsRun, type ReplyClassification, type ReplyLabel, type ToolAggregate } from './types';

export const DEMO_MODEL_ID = 'demo-sample';

/** FNV-1a, stable across runs and platforms. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Weights in REPLY_LABELS order: false_positive, fixed, risk_accepted, question, other. */
const MIX: Record<string, number[]> = {
  aikido: [20, 50, 10, 10, 10],
  snyk: [35, 35, 10, 10, 10],
  wiz: [25, 40, 15, 10, 10],
  sonar: [40, 30, 10, 10, 10],
  dependabot: [30, 40, 15, 5, 10],
  continuum: [20, 45, 15, 10, 10],
};
const DEFAULT_MIX = [25, 40, 10, 15, 10];

const hasDevReply = (r: ThreadRow) => r.comments.some((c) => c.role === 'dev' && !c.deleted);

/** Deterministic sample classification for threads with a dev reply. Keyed by thread id. */
export function demoClassify(rows: ThreadRow[]): Map<string, ReplyClassification> {
  const out = new Map<string, ReplyClassification>();
  for (const r of rows) {
    if (!hasDevReply(r)) continue;
    const h = hash(r.thread.id);
    const weights = MIX[r.thread.tool] ?? DEFAULT_MIX;
    let pick = h % weights.reduce((a, b) => a + b, 0);
    let label: ReplyLabel = REPLY_LABELS[REPLY_LABELS.length - 1];
    for (let i = 0; i < weights.length; i++) {
      if (pick < weights[i]) {
        label = REPLY_LABELS[i];
        break;
      }
      pick -= weights[i];
    }
    const lastReply = [...r.comments].reverse().find((c) => c.role === 'dev' && !c.deleted)!;
    out.set(r.thread.id, {
      label,
      confidence: 0.55 + ((hash(`${r.thread.id}:c`) % 44) / 100),
      source: 'ai',
      modelId: DEMO_MODEL_ID,
      classifiedAt: lastReply.createdAt,
      correctedBy: null,
      correctedAt: null,
    });
  }
  return out;
}

export const withClassifications = (rows: ThreadRow[], map: Map<string, ReplyClassification>): ThreadRow[] =>
  rows.map((r) => (map.has(r.thread.id) ? { ...r, classification: map.get(r.thread.id)! } : r));

const hours = (ms: number | null) => (ms === null ? 'n/a' : `${Math.round(ms / 360_000) / 10} h`);
/** Same evidence order the insights prompt asks the model for: classified replies, then pull request outcomes. */
function demoEffectiveness(a: ToolAggregate): Effectiveness {
  const fp = a.falsePositiveRate;
  if (a.classified >= 5 && fp !== null) return fp < 0.2 ? 'high' : fp < 0.35 ? 'medium' : 'low';
  const o = a.prOutcomes;
  const decided = o.merged + o.closedUnmerged;
  if (o.prs < 5 || decided === 0) return 'insufficient_data';
  const accepted = o.merged / decided;
  return accepted >= 0.6 ? 'high' : accepted >= 0.3 ? 'medium' : 'low';
}
const outcomeText = (a: ToolAggregate) =>
  `PRs: ${a.prOutcomes.merged} merged, ${a.prOutcomes.closedSuperseded} superseded, ${a.prOutcomes.closedUnmerged} closed unmerged, ${a.prOutcomes.open} open.`;

/** Valid report built from real numbers with templated text. No model is called. */
export function buildDemoReport(aggregates: ToolAggregate[], devTracking: DevTrackingRow[]): InsightsReport {
  const total = aggregates.reduce((n, a) => n + a.threads, 0);
  const ranked = [...aggregates].sort(
    (a, b) => (a.falsePositiveRate ?? 1) - (b.falsePositiveRate ?? 1) || b.withReplyPct - a.withReplyPct,
  );
  return {
    summary: `Sample analysis (no model called): ${total} findings across ${aggregates.length} tools and ${devTracking.length} engineers.`,
    tools: aggregates.map((a) => {
      const fp = a.falsePositiveRate;
      return {
        tool: a.tool,
        effectiveness: demoEffectiveness(a),
        noise: `${a.threads} threads, ${a.withReplyPct}% got a developer reply. ${outcomeText(a)}`,
        falsePositiveSignals: fp === null ? [] : [`${Math.round(fp * 100)}% of classified replies say false positive.`],
        autofixAcceptance: null,
        strengths: [`Median first reply ${hours(a.medianFirstReplyMs)}.`],
        weaknesses: [`${a.mergedWithOpenFinding} merged with an open finding.`],
        recommendations: [`Review the ${a.tool} rules behind its most disputed findings.`],
      };
    }),
    comparison: {
      ranking: ranked.map((a) => ({ tool: a.tool, rationale: `False-positive rate ${a.falsePositiveRate === null ? 'unknown' : `${Math.round(a.falsePositiveRate * 100)}%`}, ${a.withReplyPct}% replied.` })),
      notes: 'Ranking is by false-positive rate, then by reply rate.',
    },
    recommendations: ['Tune the noisiest tool first.', 'Close findings older than two weeks or record a risk acceptance.'],
    developers: devTracking.slice(0, 5).map((d) => ({
      login: d.login,
      summary: `${d.openTotal} open, median first reply ${hours(d.medianFirstReplyMs)}.`,
    })),
    metrics: aggregates,
  };
}

/** Two historical sample runs, anchored to the newest thread so they stay deterministic. */
export function demoRuns(rows: ThreadRow[]): InsightsRun[] {
  const classified = withClassifications(rows, demoClassify(rows));
  const anchor = rows.reduce((m, r) => (r.thread.createdAt > m ? r.thread.createdAt : m), '1970-01-01T00:00:00.000Z');
  const end = Date.parse(anchor);
  const make = (id: string, daysAgo: number, trigger: InsightsRun['trigger']): InsightsRun => {
    const created = new Date(end - daysAgo * 86_400_000).toISOString();
    const upTo = classified.filter((r) => r.thread.createdAt <= created);
    const aggs = buildToolAggregates(upTo);
    const dev = buildDevTracking(upTo, {}, new Date(created));
    return {
      id,
      kind: 'insights',
      trigger,
      modelId: DEMO_MODEL_ID,
      status: 'succeeded',
      createdAt: created,
      finishedAt: new Date(Date.parse(created) + 9_000).toISOString(),
      inputTokens: null,
      outputTokens: null,
      latencyMs: 9_000,
      errorCode: null,
      filters: {},
      report: buildDemoReport(aggs, dev),
      stats: { sample: true },
    };
  };
  return [make('demo-run-2', 0, 'manual'), make('demo-run-1', 7, 'schedule')];
}
