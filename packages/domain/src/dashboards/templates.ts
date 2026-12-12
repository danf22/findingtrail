import {
  BREAKDOWN_LIMIT,
  DASHBOARD_SPEC_VERSION,
  MERGED_OPEN_LIMIT,
  TOP_TABLE_LIMIT,
  TREND_WEEKS,
  WIDGET_CHARTS,
  type ChartStyle,
  type DashboardSpec,
  type DashboardWidget,
  type WidgetSize,
  type WidgetType,
} from './spec';

/** Width a widget takes when its spec sets none: numbers are small, trends and tables are wide, lists are medium. */
export function defaultWidgetSize(type: WidgetType): WidgetSize {
  if (type === 'kpi') return 'small';
  if (type === 'trend' || type === 'backlog_age' || type === 'merged_open') return 'wide';
  return 'medium';
}
export const widgetSize = (w: DashboardWidget): WidgetSize => w.size ?? defaultWidgetSize(w.type);

const PREFIX: Record<WidgetType, string> = {
  kpi: 'kpi',
  breakdown: 'by',
  trend: 'trend',
  top_table: 'top',
  backlog_age: 'backlog',
  false_positive_rate: 'fp-rate',
  response_time: 'response',
  merged_open: 'merged',
  false_positive_cost: 'fp-cost',
};
/** An id for a new widget of `type` that no widget in `taken` uses, such as `kpi-3`. */
export function nextWidgetId(type: WidgetType, taken: Iterable<string>): string {
  const used = new Set(taken);
  for (let n = 1; ; n++) {
    const id = `${PREFIX[type]}-${n}`;
    if (!used.has(id)) return id;
  }
}
/** A widget of `type` with the default options, ready to add to a dashboard. */
export function newWidget(type: WidgetType, taken: Iterable<string> = []): DashboardWidget {
  const base = { id: nextWidgetId(type, taken), filters: {} };
  switch (type) {
    case 'kpi':
      return { ...base, type, metric: 'open' };
    case 'breakdown':
      return { ...base, type, by: 'severity', limit: BREAKDOWN_LIMIT.default };
    case 'trend':
      return { ...base, type, weeks: TREND_WEEKS.default };
    case 'top_table':
      return { ...base, type, by: 'repo', limit: TOP_TABLE_LIMIT.default };
    case 'backlog_age':
      return { ...base, type };
    case 'false_positive_rate':
      return { ...base, type };
    case 'response_time':
      return { ...base, type, metric: 'first_reply', group_by: 'tool' };
    case 'merged_open':
      return { ...base, type, limit: MERGED_OPEN_LIMIT.default };
    case 'false_positive_cost':
      return { ...base, type };
  }
}

export interface DashboardTemplate {
  id: 'overview' | 'blank' | 'critical' | 'team' | 'scanners';
  title: string;
  description: string;
  spec: DashboardSpec;
}
const spec = (widgets: DashboardWidget[]): DashboardSpec => ({ version: DASHBOARD_SPEC_VERSION, widgets });

/** The fixed Overview tab as a dashboard spec, the starting point of "Customize". */
export const OVERVIEW_SPEC: DashboardSpec = spec([
  { id: 'kpi-threads', type: 'kpi', metric: 'threads', filters: {} },
  { id: 'kpi-reply', type: 'kpi', metric: 'with_reply_pct', filters: {} },
  { id: 'kpi-resolved', type: 'kpi', metric: 'resolved_pct', filters: {} },
  { id: 'kpi-first-reply', type: 'kpi', metric: 'median_first_reply', filters: {} },
  { id: 'kpi-resolution', type: 'kpi', metric: 'median_resolution', filters: {} },
  { id: 'by-tool', type: 'breakdown', by: 'tool', limit: BREAKDOWN_LIMIT.default, filters: {} },
  { id: 'by-type', type: 'breakdown', by: 'type', limit: BREAKDOWN_LIMIT.default, filters: {} },
  { id: 'by-severity', type: 'breakdown', by: 'severity', limit: BREAKDOWN_LIMIT.default, filters: {} },
  { id: 'by-repo', type: 'breakdown', by: 'repo', limit: BREAKDOWN_LIMIT.default, filters: {} },
  { id: 'trend', type: 'trend', weeks: TREND_WEEKS.default, filters: {} },
  { id: 'top-devs', type: 'top_table', by: 'developer', limit: TOP_TABLE_LIMIT.default, filters: {} },
  { id: 'merged', type: 'merged_open', limit: MERGED_OPEN_LIMIT.default, filters: {} },
]);

export const DASHBOARD_TEMPLATES: readonly DashboardTemplate[] = [
  { id: 'overview', title: 'My overview', description: 'A copy of the Overview tab to change as you like.', spec: OVERVIEW_SPEC },
  {
    id: 'blank',
    title: 'New dashboard',
    description: 'One widget to start from; add the rest yourself.',
    spec: spec([{ id: 'kpi-1', type: 'kpi', metric: 'open', filters: {} }]),
  },
  {
    id: 'critical',
    title: 'Critical risk',
    description: 'Open critical and high findings, where they are and how old they get.',
    spec: spec([
      { id: 'kpi-critical', type: 'kpi', title: 'Open critical', metric: 'open', filters: { severity: 'critical' } },
      { id: 'kpi-high', type: 'kpi', title: 'Open high', metric: 'open', filters: { severity: 'high' } },
      { id: 'kpi-merged', type: 'kpi', metric: 'merged_with_open', filters: {} },
      { id: 'top-repos', type: 'top_table', by: 'repo', limit: TOP_TABLE_LIMIT.default, filters: { severity: 'critical' } },
      { id: 'backlog', type: 'backlog_age', filters: {} },
      { id: 'trend', type: 'trend', title: 'Critical findings per week', weeks: TREND_WEEKS.default, filters: { severity: 'critical' } },
    ]),
  },
  {
    id: 'team',
    title: 'Team response',
    description: 'How fast developers reply to and resolve findings.',
    spec: spec([
      { id: 'kpi-reply', type: 'kpi', metric: 'with_reply_pct', filters: {} },
      { id: 'kpi-first-reply', type: 'kpi', metric: 'median_first_reply', filters: {} },
      { id: 'kpi-resolution', type: 'kpi', metric: 'median_resolution', filters: {} },
      { id: 'top-devs', type: 'top_table', by: 'developer', limit: TOP_TABLE_LIMIT.default, filters: {} },
      { id: 'response-repo', type: 'response_time', metric: 'first_reply', group_by: 'repo', filters: {} },
      { id: 'backlog', type: 'backlog_age', filters: {} },
    ]),
  },
  {
    id: 'scanners',
    title: 'Scanner comparison',
    description: 'Volume, noise and response per scanner tool.',
    spec: spec([
      { id: 'by-tool', type: 'breakdown', by: 'tool', limit: BREAKDOWN_LIMIT.default, filters: {} },
      { id: 'fp-rate', type: 'false_positive_rate', filters: {} },
      { id: 'fp-cost', type: 'false_positive_cost', filters: {} },
      { id: 'response-tool', type: 'response_time', metric: 'first_reply', group_by: 'tool', filters: {} },
      { id: 'resolution-tool', type: 'response_time', metric: 'resolution', group_by: 'tool', filters: {} },
    ]),
  },
];
/** Drawing style of a widget: its own, or the first style of its type. Null for types with one look. */
export function widgetChart(w: DashboardWidget): ChartStyle | null {
  const styles = (WIDGET_CHARTS as Partial<Record<WidgetType, readonly ChartStyle[]>>)[w.type];
  return styles ? (w.chart && styles.includes(w.chart) ? w.chart : styles[0]!) : null;
}
