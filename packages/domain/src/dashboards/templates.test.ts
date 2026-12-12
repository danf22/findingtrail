import { describe, expect, it } from 'vitest';
import { DASHBOARD_TEMPLATES, defaultWidgetSize, newWidget, nextWidgetId, OVERVIEW_SPEC, widgetChart, widgetSize } from './templates';
import { MAX_WIDGETS, WIDGET_TYPES } from './spec';
import { parseDashboardSpec } from './validate';

describe('dashboard templates', () => {
  it('every template is a valid spec within the widget limit', () => {
    for (const t of DASHBOARD_TEMPLATES) {
      const r = parseDashboardSpec(t.spec);
      expect(r.ok, t.id).toBe(true);
      expect(t.spec.widgets.length).toBeLessThanOrEqual(MAX_WIDGETS);
    }
    expect(OVERVIEW_SPEC.widgets).toHaveLength(12);
  });
  it('a new widget of every type is valid and gets a free id', () => {
    const taken = ['kpi-1', 'kpi-2'];
    expect(nextWidgetId('kpi', taken)).toBe('kpi-3');
    for (const type of WIDGET_TYPES) {
      const w = newWidget(type, taken);
      expect(parseDashboardSpec({ version: 1, widgets: [w] }).ok, type).toBe(true);
    }
  });
  it('sizes default by type and accept an explicit size', () => {
    expect(defaultWidgetSize('kpi')).toBe('small');
    expect(defaultWidgetSize('trend')).toBe('wide');
    expect(widgetSize({ ...newWidget('breakdown'), size: 'large' })).toBe('large');
    expect(parseDashboardSpec({ version: 1, widgets: [{ ...newWidget('kpi'), size: 'wide' }] }).ok).toBe(true);
    expect(parseDashboardSpec({ version: 1, widgets: [{ ...newWidget('kpi'), size: 'huge' }] }).ok).toBe(false);
  });
});

describe('widget look', () => {
  const ok = (w: unknown, extra: Record<string, unknown> = {}) => parseDashboardSpec({ version: 1, ...extra, widgets: [w] }).ok;
  it('accepts a color, a height and a chart style that fits the type', () => {
    expect(ok({ ...newWidget('breakdown'), color: 'green', height: 'tall', chart: 'donut' })).toBe(true);
    expect(ok({ ...newWidget('trend'), chart: 'columns' })).toBe(true);
    expect(ok({ ...newWidget('kpi'), chart: 'sparkline' })).toBe(true);
  });
  it('rejects unknown colors, a style of another type, and a style on a type with one look', () => {
    expect(ok({ ...newWidget('kpi'), color: 'pink' })).toBe(false);
    expect(ok({ ...newWidget('breakdown'), chart: 'columns' })).toBe(false);
    expect(ok({ ...newWidget('backlog_age'), chart: 'bars' })).toBe(false);
  });
  it('takes a dashboard theme', () => {
    const r = parseDashboardSpec({ version: 1, theme: 'cyan', widgets: [newWidget('kpi')] });
    expect(r.ok && r.spec.theme).toBe('cyan');
    expect(ok(newWidget('kpi'), { theme: 'gold' })).toBe(false);
  });
  it('falls back to the first style of the type', () => {
    expect(widgetChart(newWidget('breakdown'))).toBe('bars');
    expect(widgetChart({ ...newWidget('trend'), chart: 'line' })).toBe('line');
    expect(widgetChart(newWidget('backlog_age'))).toBeNull();
  });
});
