import type { Bucket } from '@findingtrail/domain';
import { Fragment } from 'react';
import { listHref } from './router';
/** Lets "owner/repo" wrap after the slash instead of in the middle of a word. */
function breakAtSlash(text: string) {
  const parts = text.split('/');
  return parts.map((p, i) => (
    <Fragment key={i}>
      {p}
      {i < parts.length - 1 ? <>/<wbr /></> : null}
    </Fragment>
  ));
}
export function BarList({
  title,
  buckets,
  label = (k: string) => k,
  color,
  limit,
}: {
  title: string;
  buckets: Bucket[];
  label?: (key: string) => string;
  /** Optional CSS color (e.g. `var(--sev-high)`) per bucket key. */
  color?: (key: string) => string | undefined;
  /** Shows only the first `limit` buckets and says how many more there are. */
  limit?: number;
}) {
  const max = Math.max(1, ...buckets.map((b) => b.count));
  const shown = limit !== undefined && buckets.length > limit ? buckets.slice(0, limit) : buckets;
  const hidden = buckets.length - shown.length;
  return (
    <section className="panel" aria-label={title}>
      <h3>{title}</h3>
      {buckets.length === 0 ? (
        <p className="panel-note">No data.</p>
      ) : (
        <ul className="bars">
          {shown.map((b) => (
            <li key={b.key}>
              <a href={listHref(b.drillDown)} aria-label={`${label(b.key)}: ${b.count}`}>
                <span>{breakAtSlash(label(b.key))}</span>
                <span className="bar" aria-hidden="true">
                  <span style={{ width: `${(b.count / max) * 100}%`, ['--bar-color' as string]: color?.(b.key) }} />
                </span>
                <span>{b.count}</span>
              </a>
            </li>
          ))}
          {hidden > 0 ? <li className="bars-more muted">+{hidden} more</li> : null}
        </ul>
      )}
    </section>
  );
}
const W = 640;
const H = 220;
const M = { l: 34, r: 14, t: 16, b: 28 };
/** Monotone cubic path through the points (no overshoot below zero or above the data). */
function smoothPath(pts: [number, number][]): string {
  const n = pts.length;
  if (n < 3) return pts.map(([px, py], i) => `${i === 0 ? 'M' : 'L'}${px.toFixed(1)} ${py.toFixed(1)}`).join(' ');
  const dx: number[] = [];
  const m: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(pts[i + 1]![0] - pts[i]![0]);
    m.push((pts[i + 1]![1] - pts[i]![1]) / (dx[i] || 1));
  }
  const t: number[] = [m[0]!];
  for (let i = 1; i < n - 1; i++) t.push(m[i - 1]! * m[i]! <= 0 ? 0 : (m[i - 1]! + m[i]!) / 2);
  t.push(m[n - 2]!);
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) {
      t[i] = 0;
      t[i + 1] = 0;
      continue;
    }
    const a = t[i]! / m[i]!;
    const b = t[i + 1]! / m[i]!;
    const h = Math.hypot(a, b);
    if (h > 3) {
      t[i] = (3 * a * m[i]!) / h;
      t[i + 1] = (3 * b * m[i]!) / h;
    }
  }
  let d = `M${pts[0]![0].toFixed(1)} ${pts[0]![1].toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const w = dx[i]! / 3;
    d += ` C${(pts[i]![0] + w).toFixed(1)} ${(pts[i]![1] + t[i]! * w).toFixed(1)} ${(pts[i + 1]![0] - w).toFixed(1)} ${(pts[i + 1]![1] - t[i + 1]! * w).toFixed(1)} ${pts[i + 1]![0].toFixed(1)} ${pts[i + 1]![1].toFixed(1)}`;
  }
  return d;
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;
/** "2026-12-09" as "Dec 9" (axis) or "Dec 9, 2026" (tooltip). */
function dayText(key: string, withYear: boolean): string | null {
  const m = DAY_KEY.exec(key);
  if (!m) return null;
  const text = `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}`;
  return withYear ? `${text}, ${m[1]}` : text;
}
/** "2025-W02" as "W02 ’25", or a day in US style: "12/9", with the year ("12/9/26") when the range spans years. */
function axisLabel(key: string, spansYears: boolean): string {
  const d = DAY_KEY.exec(key);
  if (d) return `${Number(d[2])}/${Number(d[3])}${spansYears ? `/${d[1]!.slice(2)}` : ''}`;
  const m = /^(\d{4})-(W\d{2})$/.exec(key);
  return m ? `${m[2]} ’${m[1]!.slice(2)}` : key.slice(-3);
}
/** Weekly trend as an SVG chart: area (default), line or columns. Every point is a link with an accessible name and a hover/focus tooltip. */
export function TrendChart({ title, buckets, variant = 'area', note }: { title: string; buckets: Bucket[]; variant?: 'area' | 'line' | 'columns'; note?: string }) {
  const max = Math.max(1, ...buckets.map((b) => b.count));
  const step = max <= 4 ? 1 : Math.ceil(max / 4);
  const top = Math.ceil(max / step) * step;
  const ticks = Array.from({ length: top / step + 1 }, (_, i) => i * step);
  const iw = W - M.l - M.r;
  const ih = H - M.t - M.b;
  const x = (i: number) => M.l + (buckets.length === 1 ? iw / 2 : (i / (buckets.length - 1)) * iw);
  const y = (v: number) => M.t + ih - (v / top) * ih;
  const line = smoothPath(buckets.map((b, i) => [x(i), y(b.count)]));
  const area = buckets.length > 1 ? `${line} L${x(buckets.length - 1).toFixed(1)} ${y(0)} L${x(0).toFixed(1)} ${y(0)} Z` : '';
  const every = Math.ceil(buckets.length / 6);
  const dense = buckets.length > 24;
  const hit = Math.max(3, Math.min(14, iw / Math.max(1, buckets.length) / 2));
  const daily = buckets.length > 0 && DAY_KEY.test(buckets[0]!.key);
  const spansYears = buckets.length > 0 && buckets[0]!.key.slice(0, 4) !== buckets[buckets.length - 1]!.key.slice(0, 4);
  const nameOf = (key: string) => (daily ? dayText(key, true)! : `Week ${key}`);
  const gid = `trend-fill-${title.replace(/\W+/g, '-')}`;
  return (
    <section className="panel panel-wide" aria-label={title}>
      <h3>{title}</h3>
      {note ? <p className="panel-note">{note}</p> : null}
      {buckets.length === 0 ? (
        <p className="panel-note">No data.</p>
      ) : (
        <>
          <svg className={`trend-chart trend-${variant}${dense ? ' trend-dense' : ''}`} viewBox={`0 0 ${W} ${H}`} focusable="false">
            <defs>
              <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--trend-fill, var(--chart-line))" stopOpacity="0.32" />
                <stop offset="100%" stopColor="var(--trend-fill, var(--chart-line))" stopOpacity="0.02" />
              </linearGradient>
            </defs>
            {ticks.map((t) => (
              <g key={t}>
                <line className="trend-grid" x1={M.l} x2={W - M.r} y1={y(t)} y2={y(t)} />
                <text x={M.l - 8} y={y(t) + 4} textAnchor="end">{t}</text>
              </g>
            ))}
            {variant === 'columns'
              ? buckets.map((b, i) => {
                  const bw = Math.max(4, Math.min(28, (iw / Math.max(1, buckets.length)) * 0.6));
                  return <rect key={`c-${b.key}`} className="trend-column" x={x(i) - bw / 2} y={y(b.count)} width={bw} height={Math.max(0, y(0) - y(b.count))} rx={3} />;
                })
              : null}
            {variant === 'area' && area ? <path className="trend-area" d={area} style={{ fill: `url(#${gid})` }} /> : null}
            {variant !== 'columns' ? <path className="trend-line" d={line} /> : null}
            {buckets.map((b, i) =>
              i % every === 0 || i === buckets.length - 1 ? (
                <text key={`l-${b.key}`} x={x(i)} y={H - 8} textAnchor={i === buckets.length - 1 && buckets.length > 8 ? 'end' : 'middle'}>{axisLabel(b.key, spansYears)}</text>
              ) : null,
            )}
            {buckets.map((b, i) => {
              const text = `${daily ? dayText(b.key, true) : b.key}: ${b.count}`;
              const tw = text.length * 6.6 + 14;
              const tx = Math.min(Math.max(x(i) - tw / 2, 0), W - tw);
              const ty = Math.max(y(b.count) - 34, 0);
              return (
                <g key={b.key} className="trend-point">
                  <a href={listHref(b.drillDown)} aria-label={`${nameOf(b.key)}: ${b.count}`}>
                    <title>{`${nameOf(b.key)}: ${b.count} threads`}</title>
                    <circle className="trend-hit" cx={x(i)} cy={y(b.count)} r={hit} />
                    <circle className="trend-dot" cx={x(i)} cy={y(b.count)} r={dense ? 3.5 : 4} />
                  </a>
                  <g className="trend-tip" aria-hidden="true">
                    <rect x={tx} y={ty} width={tw} height={22} rx={5} />
                    <text x={tx + tw / 2} y={ty + 15} textAnchor="middle">{text}</text>
                  </g>
                </g>
              );
            })}
          </svg>
          <ul className="legend" aria-label="Legend">
            <li><span className="swatch" aria-hidden="true" /> Threads per {daily ? 'day' : 'week'}</li>
          </ul>
        </>
      )}
    </section>
  );
}

/** Series colours of donut and pie slices: the widget accent first, then the brand palette. */
/** Slice colours: --w-s1..--w-s8 come from the widget colour (its hue first, each hue once); then extra shades. */
const SLICE_COLORS = [
  'var(--w-s1, var(--accent))', 'var(--w-s2, #7c5cff)', 'var(--w-s3, #22d3ee)', 'var(--w-s4, #16a34a)',
  'var(--w-s5, #f59e0b)', 'var(--w-s6, #db2777)', 'var(--w-s7, #64748b)', 'var(--w-s8, #0ea5e9)',
  '#a855f7', '#84cc16', '#f97316', '#14b8a6', '#e11d48', '#475569', '#8b5cf6',
];
function arc(cx: number, cy: number, r: number, inner: number, a0: number, a1: number): string {
  const p = (rad: number, a: number) => `${(cx + rad * Math.cos(a)).toFixed(2)} ${(cy + rad * Math.sin(a)).toFixed(2)}`;
  const large = a1 - a0 > Math.PI ? 1 : 0;
  if (inner <= 0) return `M${cx} ${cy} L${p(r, a0)} A${r} ${r} 0 ${large} 1 ${p(r, a1)} Z`;
  return `M${p(r, a0)} A${r} ${r} 0 ${large} 1 ${p(r, a1)} L${p(inner, a1)} A${inner} ${inner} 0 ${large} 0 ${p(inner, a0)} Z`;
}
/** Counts as a donut (default) or pie chart with a legend; every slice and legend row links to the explorer. */
export function DonutChart({
  title,
  buckets,
  label = (k: string) => k,
  color,
  pie = false,
  wide = false,
  showShare = false,
  centerLabel,
}: {
  title: string;
  buckets: Bucket[];
  label?: (key: string) => string;
  color?: (key: string) => string | undefined;
  pie?: boolean;
  /** Spans two columns of the metrics grid (large screens). */
  wide?: boolean;
  /** Adds each slice's share of the total to the legend. */
  showShare?: boolean;
  /** Small caption under the total in the middle of a donut. */
  centerLabel?: string;
}) {
  const total = buckets.reduce((s, b) => s + b.count, 0);
  const R = 70;
  const inner = pie ? 0 : 44;
  let a = -Math.PI / 2;
  const colorOf = (k: string, i: number) => color?.(k) ?? SLICE_COLORS[i % SLICE_COLORS.length]!;
  return (
    <section className={`panel donut-panel${wide ? ' panel-span2' : ''}`} aria-label={title}>
      <h3>{title}</h3>
      {total === 0 ? (
        <p className="panel-note">No data.</p>
      ) : (
        <div className="donut">
          <svg viewBox="0 0 160 160" focusable="false" className="donut-chart">
            {buckets.map((b, i) => {
              const sweep = (b.count / total) * Math.PI * 2;
              // A single full slice needs two arcs: an SVG arc cannot draw a whole circle.
              const a0 = a;
              const a1 = a + Math.min(sweep, Math.PI * 2 - 0.0001);
              a += sweep;
              return (
                <a key={b.key} href={listHref(b.drillDown)} aria-label={`${label(b.key)}: ${b.count}`}>
                  <title>{`${label(b.key)}: ${b.count} (${Math.round((b.count / total) * 100)}%)`}</title>
                  <path className="donut-slice" d={arc(80, 80, R, inner, a0, a1)} style={{ fill: colorOf(b.key, i) }} />
                </a>
              );
            })}
            {pie ? null : (
              <>
                <text x="80" y={centerLabel ? 80 : 86} textAnchor="middle" className="donut-total">{total}</text>
                {centerLabel ? <text x="80" y="97" textAnchor="middle" className="donut-caption">{centerLabel}</text> : null}
              </>
            )}
          </svg>
          <ul className={`donut-legend${showShare ? ' has-share' : ''}`}>
            {buckets.map((b, i) => (
              <li key={b.key}>
                <a href={listHref(b.drillDown)}>
                  <span className="swatch" aria-hidden="true" style={{ background: colorOf(b.key, i) }} />
                  <span>{breakAtSlash(label(b.key))}</span>
                  <span className="num">{b.count}</span>
                  {showShare ? <span className="share">{Math.round((b.count / total) * 100)}%</span> : null}
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** Tiny trend line under a headline number. */
export function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const w = 120;
  const h = 28;
  const max = Math.max(1, ...values);
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * w).toFixed(1)},${(h - 2 - (v / max) * (h - 4)).toFixed(1)}`);
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <polygon className="spark-area" points={`0,${h} ${pts.join(' ')} ${w},${h}`} />
      <polyline className="spark-line" points={pts.join(' ')} />
    </svg>
  );
}
