import type { ThreadFilters } from '../query/types';
import { FILTERS_SCHEMA } from '../chat/tools';

export const DASHBOARD_SPEC_VERSION = 1;
export const MAX_WIDGETS = 12;
export const MAX_DASHBOARDS_PER_USER = 20;
export const MAX_DASHBOARD_TITLE = 80;
export const MAX_WIDGET_TITLE = 80;
export const MAX_SPEC_CHARS = 16_384;

export const WIDGET_TYPES = ['kpi', 'breakdown', 'trend', 'top_table', 'backlog_age', 'false_positive_rate', 'response_time', 'merged_open', 'false_positive_cost'] as const;
export type WidgetType = (typeof WIDGET_TYPES)[number];

export const KPI_METRICS = ['threads', 'open', 'with_reply_pct', 'resolved_pct', 'median_first_reply', 'median_resolution', 'merged_with_open'] as const;
export type KpiMetric = (typeof KPI_METRICS)[number];
export const BREAKDOWN_BY = ['severity', 'tool', 'type', 'repo', 'developer'] as const;
export type BreakdownBy = (typeof BREAKDOWN_BY)[number];
export const TOP_TABLE_BY = ['repo', 'developer'] as const;
export type TopTableBy = (typeof TOP_TABLE_BY)[number];
export const RESPONSE_METRICS = ['first_reply', 'resolution'] as const;
export type ResponseMetric = (typeof RESPONSE_METRICS)[number];
export const RESPONSE_GROUP_BY = ['tool', 'repo', 'severity'] as const;
export type ResponseGroupBy = (typeof RESPONSE_GROUP_BY)[number];

export const BREAKDOWN_LIMIT = { min: 1, max: 15, default: 8 } as const;
export const TREND_WEEKS = { min: 4, max: 52, default: 12 } as const;
export const TOP_TABLE_LIMIT = { min: 1, max: 20, default: 5 } as const;
export const MERGED_OPEN_LIMIT = { min: 1, max: 10, default: 5 } as const;

/** Width of a widget in the dashboard grid. Absent means the type's default (`defaultWidgetSize`). */
export const WIDGET_SIZES = ['small', 'medium', 'large', 'wide'] as const;
export type WidgetSize = (typeof WIDGET_SIZES)[number];
/** Accent of a widget (bars, numbers, lines); `brand` is the app gradient. Absent: the dashboard theme. */
export const WIDGET_COLORS = ['brand', 'blue', 'violet', 'cyan', 'green', 'orange', 'red', 'neutral'] as const;
export type WidgetColor = (typeof WIDGET_COLORS)[number];
export const WIDGET_HEIGHTS = ['normal', 'tall'] as const;
export type WidgetHeight = (typeof WIDGET_HEIGHTS)[number];
/** Drawing styles per widget type; the first one is the default. Types not listed have one look. */
export const WIDGET_CHARTS = {
  kpi: ['number', 'sparkline'],
  breakdown: ['bars', 'donut', 'pie'],
  trend: ['area', 'line', 'columns'],
} as const;
export type ChartStyle = (typeof WIDGET_CHARTS)[keyof typeof WIDGET_CHARTS][number];
interface WidgetBase {
  /** Unique within the spec; `^[a-z0-9-]{1,24}$`. */
  id: string;
  title?: string;
  size?: WidgetSize;
  color?: WidgetColor;
  height?: WidgetHeight;
  /** Only for the types in `WIDGET_CHARTS`, and one of that type's styles. */
  chart?: ChartStyle;
  /** Never contains `findingsOnly`: the compute step always adds it. */
  filters: ThreadFilters;
}
export interface KpiWidget extends WidgetBase {
  type: 'kpi';
  metric: KpiMetric;
}
export interface BreakdownWidget extends WidgetBase {
  type: 'breakdown';
  by: BreakdownBy;
  limit: number;
}
export interface TrendWidget extends WidgetBase {
  type: 'trend';
  weeks: number;
}
export interface TopTableWidget extends WidgetBase {
  type: 'top_table';
  by: TopTableBy;
  limit: number;
}
export interface BacklogAgeWidget extends WidgetBase {
  type: 'backlog_age';
}
export interface FalsePositiveRateWidget extends WidgetBase {
  type: 'false_positive_rate';
}
export interface ResponseTimeWidget extends WidgetBase {
  type: 'response_time';
  metric: ResponseMetric;
  group_by: ResponseGroupBy;
}
export interface MergedOpenWidget extends WidgetBase {
  type: 'merged_open';
  limit: number;
}
export interface FalsePositiveCostWidget extends WidgetBase {
  type: 'false_positive_cost';
}
export type DashboardWidget =
  | KpiWidget
  | BreakdownWidget
  | TrendWidget
  | TopTableWidget
  | BacklogAgeWidget
  | FalsePositiveRateWidget
  | ResponseTimeWidget
  | MergedOpenWidget
  | FalsePositiveCostWidget;

export interface DashboardSpec {
  version: typeof DASHBOARD_SPEC_VERSION;
  /** Accent of every widget that sets no color of its own. Absent means `brand`. */
  theme?: WidgetColor;
  widgets: DashboardWidget[];
}
/** What the assistant proposes and the client saves: the title lives outside the spec (own column in the database). */
export interface DashboardDraft {
  title: string;
  spec: DashboardSpec;
}

export interface WidgetCatalogEntry {
  label: string;
  description: string;
  /** Option keys (besides id, type, title, filters) that belong to this widget type. */
  options: readonly string[];
}
export const WIDGET_CATALOG: Record<WidgetType, WidgetCatalogEntry> = {
  kpi: {
    label: 'KPI',
    description: `One headline number. metric: ${KPI_METRICS.join(', ')}.`,
    options: ['metric'],
  },
  breakdown: {
    label: 'Breakdown',
    description: `Bar list of finding counts. by: ${BREAKDOWN_BY.join(', ')}; limit ${BREAKDOWN_LIMIT.min}-${BREAKDOWN_LIMIT.max} (default ${BREAKDOWN_LIMIT.default}).`,
    options: ['by', 'limit'],
  },
  trend: {
    label: 'Weekly trend',
    description: `Findings per week. weeks ${TREND_WEEKS.min}-${TREND_WEEKS.max} (default ${TREND_WEEKS.default}).`,
    options: ['weeks'],
  },
  top_table: {
    label: 'Top table',
    description: `Repositories with the most open findings (by repo) or developers with the most replied threads (by developer). limit ${TOP_TABLE_LIMIT.min}-${TOP_TABLE_LIMIT.max} (default ${TOP_TABLE_LIMIT.default}).`,
    options: ['by', 'limit'],
  },
  backlog_age: {
    label: 'Backlog age',
    description: 'Open threads by age (0-7, 8-30, 31-90, 90+ days) and severity.',
    options: [],
  },
  false_positive_rate: {
    label: 'False-positive rate',
    description: 'Share of classified developer replies that call the finding a false positive, per scanner.',
    options: [],
  },
  response_time: {
    label: 'Response time',
    description: `Median hours per group. metric: ${RESPONSE_METRICS.join(', ')}; group_by: ${RESPONSE_GROUP_BY.join(', ')}.`,
    options: ['metric', 'group_by'],
  },
  false_positive_cost: {
    label: 'False-positive cost',
    description: 'Estimated developer hours and cost spent on findings that developers called false positives, per scanner, from the minutes and hourly cost set in Admin.',
    options: [],
  },
  merged_open: {
    label: 'Merged with open findings',
    description: `Merged pull requests that still have open findings. limit ${MERGED_OPEN_LIMIT.min}-${MERGED_OPEN_LIMIT.max} (default ${MERGED_OPEN_LIMIT.default}).`,
    options: ['limit'],
  },
};

/** Every option key of every widget type, in schema order. */
export const WIDGET_OPTION_KEYS = ['metric', 'by', 'limit', 'weeks', 'group_by'] as const;

/**
 * JSON schema of the `propose_dashboard` tool input. Flat on purpose: every option is optional here and
 * `parseDashboardDraft` enforces which options belong to which widget type.
 */
export function dashboardToolInputSchema(): Record<string, unknown> {
  const catalog = WIDGET_TYPES.map((t) => `${t}: ${WIDGET_CATALOG[t].description}`).join(' ');
  return {
    type: 'object',
    properties: {
      title: { type: 'string', minLength: 1, maxLength: MAX_DASHBOARD_TITLE, description: 'Dashboard title.' },
      widgets: {
        type: 'array',
        minItems: 1,
        maxItems: MAX_WIDGETS,
        description: `Widgets in display order. ${catalog}`,
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', pattern: '^[a-z0-9-]{1,24}$', description: 'Unique id within the dashboard, lowercase letters, digits and dashes.' },
            type: { type: 'string', enum: [...WIDGET_TYPES] },
            title: { type: 'string', maxLength: MAX_WIDGET_TITLE },
            size: { type: 'string', enum: [...WIDGET_SIZES], description: 'Optional width: small, medium, large or wide.' },
            color: { type: 'string', enum: [...WIDGET_COLORS], description: 'Optional accent color.' },
            height: { type: 'string', enum: [...WIDGET_HEIGHTS], description: 'Optional height: normal or tall.' },
            chart: { type: 'string', enum: [...new Set(Object.values(WIDGET_CHARTS).flat())], description: 'Optional style. kpi: number, sparkline. breakdown: bars, donut, pie. trend: area, line, columns.' },
            filters: FILTERS_SCHEMA,
            metric: { type: 'string', enum: [...new Set([...KPI_METRICS, ...RESPONSE_METRICS])], description: 'kpi: a KPI metric. response_time: first_reply or resolution.' },
            by: { type: 'string', enum: [...new Set([...BREAKDOWN_BY, ...TOP_TABLE_BY])], description: 'breakdown and top_table only.' },
            limit: { type: 'integer', minimum: 1, maximum: TOP_TABLE_LIMIT.max, description: 'breakdown (1-15), top_table (1-20) and merged_open (1-10).' },
            weeks: { type: 'integer', minimum: TREND_WEEKS.min, maximum: TREND_WEEKS.max, description: 'trend only.' },
            group_by: { type: 'string', enum: [...RESPONSE_GROUP_BY], description: 'response_time only.' },
          },
          required: ['id', 'type'],
          additionalProperties: false,
        },
      },
    },
    required: ['title', 'widgets'],
    additionalProperties: false,
  };
}

/** Short text for the model after `propose_dashboard`, and for logs. */
export function describeDashboard(draft: DashboardDraft): string {
  const widgets = draft.spec.widgets.map((w) => `${w.id} (${w.type})`).join(', ');
  return `Dashboard "${draft.title}" with ${draft.spec.widgets.length} widgets: ${widgets}. A preview is shown to the user; it is not saved until they save it.`;
}
