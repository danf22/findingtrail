export const REPLY_LABELS = ['false_positive', 'fixed', 'risk_accepted', 'question', 'other'] as const;
export type ReplyLabel = (typeof REPLY_LABELS)[number];

export const isReplyLabel = (v: unknown): v is ReplyLabel => typeof v === 'string' && (REPLY_LABELS as readonly string[]).includes(v);

export interface ReplyClassification {
  label: ReplyLabel;
  /** 0..1 */
  confidence: number;
  source: 'ai' | 'admin';
  modelId: string | null;
  classifiedAt: string | null;
  correctedBy: string | null;
  correctedAt: string | null;
}

export type Effectiveness = 'high' | 'medium' | 'low' | 'insufficient_data';
/**
 * What each effectiveness rating means. The insights prompt gives the model these thresholds and the UI shows them,
 * so the legend matches how ratings are made. "Decided PRs" are merged plus closed without merge; superseded and
 * open PRs do not count.
 */
export const EFFECTIVENESS_GUIDE: readonly { value: Effectiveness; label: string; meaning: string }[] = [
  { value: 'high', label: 'High', meaning: 'Developers act on its findings: under 20% of classified replies call them false positives, or at least 60% of decided PRs were merged.' },
  { value: 'medium', label: 'Medium', meaning: 'Mixed results: 20-35% false positives, or 30-60% of decided PRs merged.' },
  { value: 'low', label: 'Low', meaning: 'Findings are often disputed or left aside: over 35% false positives, or under 30% of decided PRs merged.' },
  { value: 'insufficient_data', label: 'Insufficient data', meaning: 'Fewer than 5 classified replies, and fewer than 5 pull requests or none merged or closed yet: not enough evidence to rate.' },
];

export interface ToolAggregate {
  tool: string;
  threads: number;
  bySeverity: Record<string, number>;
  withReplyPct: number;
  medianFirstReplyMs: number | null;
  medianResolutionMs: number | null;
  resolvedByBot: number;
  resolvedByPerson: number;
  mergedWithOpenFinding: number;
  /** Count per reply label over classified threads. */
  classificationMix: Record<string, number>;
  classified: number;
  /** false_positive / classified, 0..1; null when nothing is classified. */
  falsePositiveRate: number | null;
  /** What happened to the pull requests with this tool's findings, counted once per PR. */
  prOutcomes: PrOutcomes;
}
export interface PrOutcomes {
  prs: number;
  merged: number;
  /** Closed without merge after the bot said a newer PR replaced it or it was no longer needed ("Superseded by #12"). */
  closedSuperseded: number;
  /** Closed without merge for any other reason. */
  closedUnmerged: number;
  open: number;
}

export interface ToolInsight {
  tool: string;
  effectiveness: Effectiveness;
  noise: string;
  falsePositiveSignals: string[];
  autofixAcceptance: string | null;
  strengths: string[];
  weaknesses: string[];
  recommendations: string[];
}

export interface InsightsReport {
  summary: string;
  tools: ToolInsight[];
  comparison: { ranking: { tool: string; rationale: string }[]; notes: string };
  recommendations: string[];
  developers: { login: string; summary: string }[];
  /** Server-computed numbers; shown next to model prose instead of any number the model writes. */
  metrics: ToolAggregate[];
}

export interface InsightsRun {
  id: string;
  kind: 'insights' | 'classify' | 'test';
  trigger: 'manual' | 'schedule';
  modelId: string;
  status: 'running' | 'succeeded' | 'partial' | 'failed';
  createdAt: string;
  finishedAt: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  latencyMs: number | null;
  errorCode: string | null;
  filters: { repo?: string; from?: string; to?: string };
  report: InsightsReport | null;
  stats: Record<string, unknown>;
}
