import { ToolInputError, parseToolFilters } from '../chat/tools';
import {
  BREAKDOWN_BY,
  BREAKDOWN_LIMIT,
  DASHBOARD_SPEC_VERSION,
  KPI_METRICS,
  MAX_DASHBOARD_TITLE,
  MAX_SPEC_CHARS,
  MAX_WIDGETS,
  MAX_WIDGET_TITLE,
  MERGED_OPEN_LIMIT,
  RESPONSE_GROUP_BY,
  RESPONSE_METRICS,
  TOP_TABLE_BY,
  TOP_TABLE_LIMIT,
  TREND_WEEKS,
  WIDGET_CATALOG,
  WIDGET_CHARTS,
  WIDGET_COLORS,
  WIDGET_HEIGHTS,
  WIDGET_SIZES,
  type ChartStyle,
  WIDGET_TYPES,
  type DashboardDraft,
  type DashboardSpec,
  type DashboardWidget,
  type WidgetType,
} from './spec';

export type SpecResult = { ok: true; spec: DashboardSpec } | { ok: false; message: string };
export type DraftResult = { ok: true; draft: DashboardDraft } | { ok: false; message: string };

const bad = (m: string): never => {
  throw new ToolInputError(m);
};
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const ID = /^[a-z0-9-]{1,24}$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

function onlyKeys(o: Record<string, unknown>, allowed: readonly string[], where: string) {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) bad(`${where}: unknown field "${k.slice(0, 40)}"`);
}
function title(v: unknown, where: string, max: number): string {
  if (typeof v !== 'string') return bad(`${where} must be a string`);
  const t = v.trim();
  if (t.length === 0 || t.length > max) bad(`${where} must be 1-${max} characters`);
  if (CONTROL.test(t)) bad(`${where} must not contain control characters`);
  return t;
}
function oneOf<T extends string>(v: unknown, allowed: readonly T[], where: string, def?: T): T {
  if (v === undefined && def !== undefined) return def;
  if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) return bad(`${where} must be one of ${allowed.join(', ')}`);
  return v as T;
}
function int(v: unknown, where: string, range: { min: number; max: number; default: number }): number {
  if (v === undefined) return range.default;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < range.min || v > range.max) bad(`${where} must be an integer from ${range.min} to ${range.max}`);
  return v as number;
}

function parseWidget(raw: unknown, index: number): DashboardWidget {
  const at = `widgets[${index}]`;
  if (!isRecord(raw)) return bad(`${at} must be an object`);
  const type = oneOf<WidgetType>(raw.type, WIDGET_TYPES, `${at}.type`);
  const where = `${at} (${type})`;
  const charts = (WIDGET_CHARTS as Partial<Record<WidgetType, readonly ChartStyle[]>>)[type];
  onlyKeys(raw, ['id', 'type', 'title', 'size', 'color', 'height', ...(charts ? ['chart'] : []), 'filters', ...WIDGET_CATALOG[type].options], where);
  if (typeof raw.id !== 'string' || !ID.test(raw.id)) bad(`${where}: id must match ${ID.source}`);
  const base = {
    id: raw.id as string,
    ...(raw.title === undefined ? {} : { title: title(raw.title, `${where}: title`, MAX_WIDGET_TITLE) }),
    ...(raw.size === undefined ? {} : { size: oneOf(raw.size, WIDGET_SIZES, `${where}: size`) }),
    ...(raw.color === undefined ? {} : { color: oneOf(raw.color, WIDGET_COLORS, `${where}: color`) }),
    ...(raw.height === undefined ? {} : { height: oneOf(raw.height, WIDGET_HEIGHTS, `${where}: height`) }),
    ...(raw.chart === undefined || !charts ? {} : { chart: oneOf(raw.chart, charts, `${where}: chart`) }),
    filters: parseToolFilters(raw.filters),
  };
  switch (type) {
    case 'kpi':
      return { ...base, type, metric: oneOf(raw.metric, KPI_METRICS, `${where}: metric`) };
    case 'breakdown':
      return { ...base, type, by: oneOf(raw.by, BREAKDOWN_BY, `${where}: by`), limit: int(raw.limit, `${where}: limit`, BREAKDOWN_LIMIT) };
    case 'trend':
      return { ...base, type, weeks: int(raw.weeks, `${where}: weeks`, TREND_WEEKS) };
    case 'top_table':
      return { ...base, type, by: oneOf(raw.by, TOP_TABLE_BY, `${where}: by`), limit: int(raw.limit, `${where}: limit`, TOP_TABLE_LIMIT) };
    case 'backlog_age':
      return { ...base, type };
    case 'false_positive_rate':
      return { ...base, type };
    case 'response_time':
      return {
        ...base,
        type,
        metric: oneOf(raw.metric, RESPONSE_METRICS, `${where}: metric`),
        group_by: oneOf(raw.group_by, RESPONSE_GROUP_BY, `${where}: group_by`),
      };
    case 'merged_open':
      return { ...base, type, limit: int(raw.limit, `${where}: limit`, MERGED_OPEN_LIMIT) };
    case 'false_positive_cost':
      return { ...base, type };
  }
}

function specOrThrow(raw: unknown): DashboardSpec {
  if (!isRecord(raw)) return bad('spec must be an object');
  onlyKeys(raw, ['version', 'theme', 'widgets'], 'spec');
  if (raw.version !== DASHBOARD_SPEC_VERSION) bad(`spec.version must be ${DASHBOARD_SPEC_VERSION}`);
  if (!Array.isArray(raw.widgets) || raw.widgets.length === 0) return bad('spec.widgets must be a non-empty array');
  if (raw.widgets.length > MAX_WIDGETS) bad(`a dashboard has at most ${MAX_WIDGETS} widgets`);
  const ids = new Set<string>();
  const widgets = raw.widgets.map((w, i) => {
    const parsed = parseWidget(w, i);
    if (ids.has(parsed.id)) bad(`duplicate widget id "${parsed.id}"`);
    ids.add(parsed.id);
    return parsed;
  });
  const spec: DashboardSpec = {
    version: DASHBOARD_SPEC_VERSION,
    ...(raw.theme === undefined ? {} : { theme: oneOf(raw.theme, WIDGET_COLORS, 'spec.theme') }),
    widgets,
  };
  if (JSON.stringify(spec).length > MAX_SPEC_CHARS) bad(`spec is larger than ${MAX_SPEC_CHARS} characters`);
  return spec;
}

/**
 * Strict parser for a dashboard spec coming from the model or the database. Unknown keys, bad enums and out-of-range
 * numbers are rejected (never clamped); defaults are applied so the result is fully explicit. Messages are safe to return to the model.
 */
export function parseDashboardSpec(raw: unknown): SpecResult {
  try {
    return { ok: true, spec: specOrThrow(raw) };
  } catch (e) {
    if (e instanceof ToolInputError) return { ok: false, message: e.message };
    throw e;
  }
}

function draftOrThrow(raw: unknown): DashboardDraft {
  if (!isRecord(raw)) return bad('dashboard must be an object');
  onlyKeys(raw, ['title', 'spec'], 'dashboard');
  return { title: title(raw.title, 'title', MAX_DASHBOARD_TITLE), spec: specOrThrow(raw.spec) };
}

/** Validates `{ title, spec }`. */
export function parseDashboardDraft(raw: unknown): DraftResult {
  try {
    return { ok: true, draft: draftOrThrow(raw) };
  } catch (e) {
    if (e instanceof ToolInputError) return { ok: false, message: e.message };
    throw e;
  }
}

/** Validates the flat `propose_dashboard` tool input `{ title, widgets }` and wraps it into a draft. */
export function parseDashboardToolInput(raw: unknown): DraftResult {
  if (!isRecord(raw)) return { ok: false, message: 'input must be a JSON object' };
  const extra = Object.keys(raw).find((k) => k !== 'title' && k !== 'widgets');
  if (extra !== undefined) return { ok: false, message: `unknown field "${extra.slice(0, 40)}"` };
  return parseDashboardDraft({ title: raw.title, spec: { version: DASHBOARD_SPEC_VERSION, widgets: raw.widgets } });
}
