import { SEVERITIES, SEVERITY_LABEL } from './labels';

/** Stacked bar of counts per severity, with a short legend. Reads as text for screen readers. */
export function SeverityBar({ counts }: { counts: Partial<Record<string, number>> }) {
  const parts = SEVERITIES.filter((s) => (counts[s] ?? 0) > 0).map((s) => ({ s, n: counts[s] ?? 0 }));
  if (parts.length === 0) return <span className="muted">—</span>;
  const text = parts.map((p) => `${p.n} ${SEVERITY_LABEL[p.s]}`).join(', ');
  return (
    <span className="sevbar" role="img" aria-label={text} title={text}>
      <span className="sevbar-track" aria-hidden="true">
        {parts.map((p) => (
          <span key={p.s} className={`sevbar-seg dist-${p.s}`} style={{ flexGrow: p.n }} />
        ))}
      </span>
      <span className="sevbar-legend" aria-hidden="true">
        {parts.map((p) => (
          <span key={p.s} className={`sevbar-key dist-${p.s}`}>
            {p.n} {SEVERITY_LABEL[p.s]}
          </span>
        ))}
      </span>
    </span>
  );
}
