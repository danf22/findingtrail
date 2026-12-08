import {
  aggregateSnapshots,
  type Aggregate,
  type BacklogList,
  type Bucket,
  type MergedOpenList,
  buildBacklog,
  buildMergedWithOpenFinding,
  topDevs,
  topRepos,
  type ThreadFilters,
} from '@aikido-insights/domain';
import { useDataSource } from '../data/DataProvider';
import { BarList, TrendBars } from './charts';
import { formatDate, SEVERITY_LABEL, typeLabel } from './labels';
import { listHref, metricsHref, navigate, threadHref } from './router';
import { useAsync } from './useAsync';
export function formatDuration(ms: number | null): string {
  if (ms === null) return '—';
  const hours = ms / 3_600_000;
  return hours < 48 ? `${Math.round(hours * 10) / 10} h` : `${Math.round((hours / 24) * 10) / 10} d`;
}
interface DashboardData {
  agg: Aggregate;
  repos: string[];
  backlog: BacklogList;
  merged: MergedOpenList;
  devs: Bucket[];
  repoTop: Bucket[];
}
export function Dashboard({ filters }: { filters: ThreadFilters }) {
  const source = useDataSource();
  const range = { repo: filters.repo, from: filters.from, to: filters.to };
  const { state, retry } = useAsync(async () => {
    const [snapshots, rows] = await Promise.all([source.getSnapshots({ repo: range.repo }), source.listAllThreadRows()]);
    const agg = aggregateSnapshots(snapshots, range);
    return {
      agg,
      repos: [...new Set(rows.map((r) => r.thread.repo))].sort(),
      backlog: buildBacklog(rows, agg.filters),
      merged: buildMergedWithOpenFinding(rows, agg.filters),
      devs: topDevs(rows, agg.filters),
      repoTop: topRepos(rows, { ...agg.filters, repo: undefined }),
    };
  }, JSON.stringify(range));
  const set = (patch: Partial<ThreadFilters>) => {
    const next = { ...range, ...patch };
    for (const k of Object.keys(next) as (keyof typeof next)[]) if (!next[k]) delete next[k];
    navigate(metricsHref(next), true);
  };
  return (
    <section aria-labelledby="titulo-metricas">
      <h2 id="titulo-metricas">Métricas</h2>
      <form className="filters" aria-label="Filtros de métricas" onSubmit={(e) => e.preventDefault()}>
        <label>
          Repositorio
          <select value={filters.repo ?? ''} onChange={(e) => set({ repo: e.target.value || undefined })}>
            <option value="">Todos</option>
            {(state.status === 'ready' ? state.data.repos : filters.repo ? [filters.repo] : []).map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
        </label>
        <label>
          Desde
          <input type="date" value={filters.from ?? ''} onChange={(e) => set({ from: e.target.value || undefined })} />
        </label>
        <label>
          Hasta
          <input type="date" value={filters.to ?? ''} onChange={(e) => set({ to: e.target.value || undefined })} />
        </label>
      </form>
      {state.status === 'loading' ? <p role="status">Cargando métricas…</p> : null}
      {state.status === 'error' ? (
        <div role="alert">
          <p>No se pudieron cargar las métricas.</p>
          <button type="button" onClick={retry}>Reintentar</button>
        </div>
      ) : null}
      {state.status === 'ready' ? <Body data={state.data} /> : null}
    </section>
  );
}
function Body({ data }: { data: DashboardData }) {
  const { agg, backlog, merged, devs, repoTop } = data;
  if (agg.total.count === 0) return <p role="status">No hay datos para el rango seleccionado.</p>;
  return (
    <>
      <div className="cards">
        <MetricCard label="Hilos" value={String(agg.total.count)} href={listHref(agg.total.drillDown)} />
        <MetricCard label="Con respuesta de dev" value={`${agg.withReply.pct} %`} detail={`${agg.withReply.count} hilos`} href={listHref(agg.withReply.drillDown)} />
        <MetricCard label="Resueltos" value={`${agg.resolved.pct} %`} detail={`${agg.resolved.count} hilos`} href={listHref(agg.resolved.drillDown)} />
        <MetricCard label="Mediana a primera respuesta" value={formatDuration(agg.medianReply.medianMs)} detail={`${agg.medianReply.count} hilos`} href={listHref(agg.medianReply.drillDown)} />
        <MetricCard label="Mediana a resolución" value={formatDuration(agg.medianResolution.medianMs)} detail={`${agg.medianResolution.count} hilos`} href={listHref(agg.medianResolution.drillDown)} />
      </div>
      <div className="panels">
        <BarList title="Por tipo de hallazgo" buckets={agg.byType} label={typeLabel} />
        <BarList title="Por severidad" buckets={agg.bySeverity} label={(k) => SEVERITY_LABEL[k as keyof typeof SEVERITY_LABEL] ?? k} />
        <BarList title="Por repositorio" buckets={agg.byRepo} />
        <TrendBars title="Tendencia semanal" buckets={agg.trend} />
        <BarList title="Top devs (hilos en los que respondieron)" buckets={devs} />
        <BarList title="Top repositorios (hilos abiertos)" buckets={repoTop} />
        <section className="panel" aria-label="Backlog sin respuesta">
          <h3>
            Backlog sin respuesta: <a href={listHref(backlog.drillDown)}>{backlog.count} hilos</a>
          </h3>
          {backlog.items.length === 0 ? (
            <p className="muted">Sin hilos pendientes.</p>
          ) : (
            <ol>
              {backlog.items.map((r) => (
                <li key={r.thread.id}>
                  <a href={threadHref(r.thread.id, backlog.drillDown)}>
                    {r.thread.repo} PR #{r.thread.prNumber}
                  </a>{' '}
                  · {SEVERITY_LABEL[r.thread.severity]} · {formatDate(r.thread.createdAt)}
                </li>
              ))}
            </ol>
          )}
        </section>
        <section className="panel" aria-label="PRs mergeados con hallazgo abierto">
          <h3>
            PRs mergeados con hallazgo abierto: <a href={listHref(merged.drillDown)}>{merged.count} hilos</a>
          </h3>
          {merged.prs.length === 0 ? (
            <p className="muted">Ninguno.</p>
          ) : (
            <ul>
              {merged.prs.map((p) => (
                <li key={`${p.repo}#${p.number}`}>
                  <a href={listHref(p.drillDown)}>
                    {p.repo} #{p.number}
                  </a>{' '}
                  · {p.openThreads} abiertos
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
function MetricCard({ label, value, detail, href }: { label: string; value: string; detail?: string; href: string }) {
  return (
    <div className="card">
      <a href={href} aria-label={`${label}: ${value}${detail ? ` (${detail})` : ''}`}>
        <span>{label}</span>
        <span className="value">{value}</span>
        {detail ? <span className="muted">{detail}</span> : null}
      </a>
    </div>
  );
}
