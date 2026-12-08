import type { Bucket } from '@aikido-insights/domain';
import { listHref } from './router';
export function BarList({ title, buckets, label = (k: string) => k }: { title: string; buckets: Bucket[]; label?: (key: string) => string }) {
  const max = Math.max(1, ...buckets.map((b) => b.count));
  return (
    <section className="panel" aria-label={title}>
      <h3>{title}</h3>
      {buckets.length === 0 ? (
        <p className="muted">Sin datos.</p>
      ) : (
        <ul className="bars">
          {buckets.map((b) => (
            <li key={b.key}>
              <a href={listHref(b.drillDown)} aria-label={`${label(b.key)}: ${b.count}`}>
                <span>{label(b.key)}</span>
                <span className="bar" aria-hidden="true"><span style={{ width: `${(b.count / max) * 100}%` }} /></span>
                <span>{b.count}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
export function TrendBars({ title, buckets }: { title: string; buckets: Bucket[] }) {
  const max = Math.max(1, ...buckets.map((b) => b.count));
  return (
    <section className="panel" aria-label={title}>
      <h3>{title}</h3>
      {buckets.length === 0 ? (
        <p className="muted">Sin datos.</p>
      ) : (
        <div className="trend">
          {buckets.map((b) => (
            <a key={b.key} href={listHref(b.drillDown)} aria-label={`Semana ${b.key}: ${b.count}`}>
              {b.count}
              <span style={{ height: `${(b.count / max) * 100}px` }} />
              {b.key.slice(-3)}
            </a>
          ))}
        </div>
      )}
    </section>
  );
}
