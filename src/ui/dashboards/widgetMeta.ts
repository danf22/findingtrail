import {
  BREAKDOWN_LIMIT,
  MERGED_OPEN_LIMIT,
  TOP_TABLE_LIMIT,
  TREND_WEEKS,
  type BreakdownBy,
  type ChartStyle,
  type WidgetColor,
  type WidgetHeight,
  type KpiMetric,
  type ResponseGroupBy,
  type ResponseMetric,
  type TopTableBy,
  type WidgetSize,
  type WidgetType,
} from '@findingtrail/domain';

/** What each widget type shows, in the words of the add-widget gallery. */
export const WIDGET_INFO: Record<WidgetType, { label: string; description: string }> = {
  kpi: { label: 'Number', description: 'One headline number, such as open findings or the reply rate.' },
  breakdown: { label: 'Breakdown', description: 'Findings counted by severity, tool, type, repository or developer.' },
  trend: { label: 'Weekly trend', description: 'Findings per week over the last weeks.' },
  top_table: { label: 'Top list', description: 'Repositories with the most open findings, or the most active developers.' },
  backlog_age: { label: 'Backlog age', description: 'Open findings by how old they are and their severity.' },
  false_positive_rate: { label: 'False-positive rate', description: 'Share of developer replies that call the finding a false positive, per scanner.' },
  response_time: { label: 'Response time', description: 'Median time to first reply or to resolution, per tool, repository or severity.' },
  false_positive_cost: { label: 'False-positive cost', description: 'Estimated developer hours and cost spent on false positives, per scanner.' },
  merged_open: { label: 'Merged with open findings', description: 'Merged pull requests that still have open findings.' },
};
export const KPI_OPTIONS: { value: KpiMetric; label: string }[] = [
  { value: 'threads', label: 'Threads' },
  { value: 'open', label: 'Open threads' },
  { value: 'with_reply_pct', label: 'With dev reply (%)' },
  { value: 'resolved_pct', label: 'Resolved (%)' },
  { value: 'median_first_reply', label: 'Median time to first reply' },
  { value: 'median_resolution', label: 'Median time to resolution' },
  { value: 'merged_with_open', label: 'Merged PRs with open finding' },
];
export const BREAKDOWN_OPTIONS: { value: BreakdownBy; label: string }[] = [
  { value: 'severity', label: 'Severity' },
  { value: 'tool', label: 'Tool' },
  { value: 'type', label: 'Finding type' },
  { value: 'repo', label: 'Repository' },
  { value: 'developer', label: 'Developer' },
];
export const TOP_OPTIONS: { value: TopTableBy; label: string }[] = [
  { value: 'repo', label: 'Repositories (open findings)' },
  { value: 'developer', label: 'Developers (threads replied in)' },
];
export const RESPONSE_METRIC_OPTIONS: { value: ResponseMetric; label: string }[] = [
  { value: 'first_reply', label: 'Time to first reply' },
  { value: 'resolution', label: 'Time to resolution' },
];
export const RESPONSE_GROUP_OPTIONS: { value: ResponseGroupBy; label: string }[] = [
  { value: 'tool', label: 'Tool' },
  { value: 'repo', label: 'Repository' },
  { value: 'severity', label: 'Severity' },
];
export const SIZE_OPTIONS: { value: WidgetSize; label: string }[] = [
  { value: 'small', label: 'Small' },
  { value: 'medium', label: 'Medium' },
  { value: 'large', label: 'Large' },
  { value: 'wide', label: 'Full width' },
];
export const LIMITS = { breakdown: BREAKDOWN_LIMIT, top_table: TOP_TABLE_LIMIT, merged_open: MERGED_OPEN_LIMIT, weeks: TREND_WEEKS };
export const COLOR_OPTIONS: { value: WidgetColor; label: string }[] = [
  { value: 'brand', label: 'Brand' },
  { value: 'blue', label: 'Blue' },
  { value: 'violet', label: 'Violet' },
  { value: 'cyan', label: 'Cyan' },
  { value: 'green', label: 'Green' },
  { value: 'orange', label: 'Orange' },
  { value: 'red', label: 'Red' },
  { value: 'neutral', label: 'Neutral' },
];
export const CHART_LABEL: Record<ChartStyle, string> = {
  number: 'Number',
  sparkline: 'Number + trend',
  bars: 'Bars',
  donut: 'Donut',
  pie: 'Pie',
  area: 'Area',
  line: 'Line',
  columns: 'Columns',
};
export const HEIGHT_OPTIONS: { value: WidgetHeight; label: string }[] = [
  { value: 'normal', label: 'Normal' },
  { value: 'tall', label: 'Tall' },
];
