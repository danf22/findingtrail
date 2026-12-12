import { applyFilters } from '../query/filters';
import type { ThreadFilters, ThreadRow } from '../query/types';

/**
 * Assumptions behind the cost estimate. Nothing in GitHub says how long a developer spent on a finding, so the cost
 * is the number of findings developers called false positives times the minutes an admin says one takes, at an
 * hourly cost.
 */
export interface CostSettings {
  /** Minutes a developer spends to look at a finding, decide it is a false positive and answer. */
  minutesPerFalsePositive: number;
  /** Fully loaded cost of one developer hour. */
  hourlyRate: number;
  /** ISO 4217 code, for display only. */
  currency: string;
}
export const DEFAULT_COST: CostSettings = { minutesPerFalsePositive: 15, hourlyRate: 75, currency: 'USD' };
export const COST_MINUTES = { min: 1, max: 480 } as const;
export const COST_RATE = { min: 0, max: 2000 } as const;
export const COST_CURRENCIES = ['USD', 'EUR', 'GBP', 'COP', 'MXN', 'BRL', 'CAD', 'AUD'] as const;

/** Valid settings from stored values; anything out of range falls back to the default. */
export function resolveCostSettings(raw: { minutes?: unknown; rate?: unknown; currency?: unknown }): CostSettings {
  const minutes = typeof raw.minutes === 'number' && Number.isInteger(raw.minutes) && raw.minutes >= COST_MINUTES.min && raw.minutes <= COST_MINUTES.max ? raw.minutes : DEFAULT_COST.minutesPerFalsePositive;
  const rate = typeof raw.rate === 'number' && Number.isFinite(raw.rate) && raw.rate >= COST_RATE.min && raw.rate <= COST_RATE.max ? raw.rate : DEFAULT_COST.hourlyRate;
  const currency = typeof raw.currency === 'string' && (COST_CURRENCIES as readonly string[]).includes(raw.currency) ? raw.currency : DEFAULT_COST.currency;
  return { minutesPerFalsePositive: minutes, hourlyRate: rate, currency };
}

export interface ToolCost {
  tool: string;
  /** Findings (not routine updates or passed scans) of the tool in scope. */
  findings: number;
  /** Findings with a classified developer reply. */
  classified: number;
  /** Replies labelled false positive (AI or an admin correction). */
  falsePositives: number;
  hours: number;
  cost: number;
  /** Threads labelled false positive, for the drill-down. */
  drillDown: ThreadFilters;
}
export interface CostSummary {
  settings: CostSettings;
  tools: ToolCost[];
  total: { falsePositives: number; hours: number; cost: number };
}
const round1 = (n: number) => Math.round(n * 10) / 10;
const round0 = (n: number) => Math.round(n);

/** Estimated developer time and cost spent on false positives, per scanner, most expensive first. */
export function falsePositiveCost(rows: ThreadRow[], settings: CostSettings = DEFAULT_COST, filters: ThreadFilters = {}): CostSummary {
  const scoped = applyFilters(rows, { ...filters, findingsOnly: true });
  const byTool = new Map<string, { findings: number; classified: number; fp: number }>();
  for (const r of scoped) {
    const t = byTool.get(r.thread.tool) ?? { findings: 0, classified: 0, fp: 0 };
    t.findings++;
    if (r.classification) {
      t.classified++;
      if (r.classification.label === 'false_positive') t.fp++;
    }
    byTool.set(r.thread.tool, t);
  }
  const perFp = settings.minutesPerFalsePositive / 60;
  const tools = [...byTool.entries()]
    .map(([tool, t]): ToolCost => ({
      tool,
      findings: t.findings,
      classified: t.classified,
      falsePositives: t.fp,
      hours: round1(t.fp * perFp),
      cost: round0(t.fp * perFp * settings.hourlyRate),
      drillDown: { ...filters, findingsOnly: true, tool, classification: 'false_positive' },
    }))
    .sort((a, b) => b.falsePositives - a.falsePositives || a.tool.localeCompare(b.tool));
  const fp = tools.reduce((n, t) => n + t.falsePositives, 0);
  return { settings, tools, total: { falsePositives: fp, hours: round1(fp * perFp), cost: round0(fp * perFp * settings.hourlyRate) } };
}

/** "$1,250" style text in the settings' currency. */
export function formatCost(value: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 0 }).format(value);
  } catch {
    return `${Math.round(value)} ${currency}`;
  }
}
