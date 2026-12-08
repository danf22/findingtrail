import type { Page } from '../data';
import type { ThreadFilters, ThreadRow } from '@aikido-insights/domain';
import { formatDate, PR_STATE_LABEL, SEVERITY_LABEL, typeLabel } from './labels';
import { threadHref } from './router';
import type { AsyncState } from './useAsync';
export function ThreadList({
  state,
  retry,
  filters,
  onPage,
}: {
  state: AsyncState<Page<ThreadRow>>;
  retry: () => void;
  filters: ThreadFilters;
  onPage: (page: number) => void;
}) {
  if (state.status === 'loading') return <p role="status">Cargando hilos…</p>;
  if (state.status === 'error') {
    return (
      <div role="alert">
        <p>No se pudieron cargar los hilos.</p>
        <button type="button" onClick={retry}>Reintentar</button>
      </div>
    );
  }
  const { items, total, page, pageCount } = state.data;
  if (total === 0) return <p role="status">No hay hilos que coincidan con los filtros.</p>;
  return (
    <>
      <p className="count" aria-live="polite">{total} hilos</p>
      <table className="threads">
        <thead>
          <tr>
            <th>Repositorio</th><th>PR</th><th>Tipo</th><th>Severidad</th><th>Estado</th><th>Respuesta</th><th>Archivo</th><th>Fecha</th>
          </tr>
        </thead>
        <tbody>
          {items.map(({ thread: t, pr }) => (
            <tr key={t.id}>
              <td data-label="Repositorio">{t.repo}</td>
              <td data-label="PR">
                #{t.prNumber} {pr ? <span className="muted">({PR_STATE_LABEL[pr.state]})</span> : null}
              </td>
              <td data-label="Tipo">{typeLabel(t.findingType)}</td>
              <td data-label="Severidad"><span className={`sev sev-${t.severity}`}>{SEVERITY_LABEL[t.severity]}</span></td>
              <td data-label="Estado">{t.resolved ? 'Resuelto' : 'Abierto'}</td>
              <td data-label="Respuesta">{t.firstDevReplyAt ? 'Con respuesta' : 'Sin respuesta'}</td>
              <td data-label="Archivo">{t.path ? `${t.path}${t.line ? `:${t.line}` : ''}` : '—'}</td>
              <td data-label="Fecha">
                <a href={threadHref(t.id, filters)} aria-label={`Abrir hilo ${t.repo} PR ${t.prNumber} del ${formatDate(t.createdAt)}`}>
                  {formatDate(t.createdAt)}
                </a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <nav className="pager" aria-label="Paginación">
        <button type="button" disabled={page === 0} onClick={() => onPage(page - 1)}>Anterior</button>
        <span>Página {page + 1} de {pageCount}</span>
        <button type="button" disabled={page >= pageCount - 1} onClick={() => onPage(page + 1)}>Siguiente</button>
      </nav>
    </>
  );
}
