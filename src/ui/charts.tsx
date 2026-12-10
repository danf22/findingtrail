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
}: {
  title: string;
  buckets: Bucket[];
  label?: (key: string) => string;
  /** Optional CSS color (e.g. `var(--sev-high)`) per bucket key. */
  color?: (key: string) => string | undefined;
}) {
  const max = Math.max(1, ...buckets.map((b) => b.count));
  return (
    <section className="panel" aria-label={title}>
      <h3>{title}</h3>
      {buckets.length === 0 ? (
        <p className="panel-note">No data.</p>
      ) : (
        <ul className="bars">
          {buckets.map((b) => (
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
        </ul>
      )}
    </section>
  );
}
const W = 640;
const H = 220;
const M = { l: 34, r: 14, t: 16, b: 28 };
/** Weekly trend as an SVG area/line chart. Every point is a link with an accessible name and a hover/focus tooltip. */
export function TrendChart({ title, buckets }: { title: string; buckets: Bucket[] }) {
  const max = Math.max(1, ...buckets.map((b) => b.count));
  const step = max <= 4 ? 1 : Math.ceil(max / 4);
  const top = Math.ceil(max / step) * step;
  const ticks = Array.from({ length: top / step + 1 }, (_, i) => i * step);
  const iw = W - M.l - M.r;
  const ih = H - M.t - M.b;
  const x = (i: number) => M.l + (buckets.length === 1 ? iw / 2 : (i / (buckets.length - 1)) * iw);
  const y = (v: number) => M.t + ih - (v / top) * ih;
  const line = buckets.map((b, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)} ${y(b.count).toFixed(1)}`).join(' ');
  const area = buckets.length > 1 ? `${line} L${x(buckets.length - 1).toFixed(1)} ${y(0)} L${x(0).toFixed(1)} ${y(0)} Z` : '';
  const every = Math.ceil(buckets.length / 8);
  return (
    <section className="panel panel-wide" aria-label={title}>
      <h3>{title}</h3>
      {buckets.length === 0 ? (
        <p className="panel-note">No data.</p>
      ) : (
        <>
          <svg className="trend-chart" viewBox={`0 0 ${W} ${H}`} focusable="false">
            {ticks.map((t) => (
              <g key={t}>
                <line className="trend-grid" x1={M.l} x2={W - M.r} y1={y(t)} y2={y(t)} />
                <text x={M.l - 8} y={y(t) + 4} textAnchor="end">{t}</text>
              </g>
            ))}
            {area ? <path className="trend-area" d={area} /> : null}
            <path className="trend-line" d={line} />
            {buckets.map((b, i) =>
              i % every === 0 || i === buckets.length - 1 ? (
                <text key={`l-${b.key}`} x={x(i)} y={H - 8} textAnchor="middle">{b.key.slice(-3)}</text>
              ) : null,
            )}
            {buckets.map((b, i) => {
              const text = `${b.key}: ${b.count}`;
              const tw = text.length * 6.6 + 14;
              const tx = Math.min(Math.max(x(i) - tw / 2, 0), W - tw);
              const ty = Math.max(y(b.count) - 34, 0);
              return (
                <g key={b.key} className="trend-point">
                  <a href={listHref(b.drillDown)} aria-label={`Week ${b.key}: ${b.count}`}>
                    <title>{`Week ${b.key}: ${b.count} threads`}</title>
                    <circle className="trend-hit" cx={x(i)} cy={y(b.count)} r={14} />
                    <circle className="trend-dot" cx={x(i)} cy={y(b.count)} r={4} />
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
            <li><span className="swatch" aria-hidden="true" /> Threads per week</li>
          </ul>
        </>
      )}
    </section>
  );
}
