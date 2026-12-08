import { useDataSource } from '../data/DataProvider';
import { filtersFromSearch } from '@aikido-insights/domain';
import { formatDateTime, PR_STATE_LABEL, SEVERITY_LABEL, safeUrl, typeLabel } from './labels';
import { Markdown } from './Markdown';
import { listHref } from './router';
import { useAsync } from './useAsync';
const ROLE_LABEL = { aikido: 'Aikido', dev: 'Dev', otro_bot: 'Otro bot' } as const;
export function ThreadDetail({ id, back }: { id: string; back: string }) {
  const source = useDataSource();
  const { state, retry } = useAsync(() => source.getThread(id), id);
  const backLink = <a href={listHref(filtersFromSearch(back))}>← Volver a la lista</a>;
  if (state.status === 'loading') return <p role="status">Cargando hilo…</p>;
  if (state.status === 'error') {
    return (
      <div role="alert">
        <p>No se pudo cargar el hilo.</p>
        <button type="button" onClick={retry}>Reintentar</button> {backLink}
      </div>
    );
  }
  if (!state.data) {
    return (
      <p role="status">
        El hilo no existe. {backLink}
      </p>
    );
  }
  const { row, approximate } = state.data;
  const { thread: t, pr } = row;
  const prUrl = safeUrl(pr?.url);
  return (
    <article aria-labelledby="titulo-hilo">
      <p>{backLink}</p>
      <h2 id="titulo-hilo">
        {t.repo} · PR #{t.prNumber}
      </h2>
      <dl className="meta">
        <dt>Tipo</dt><dd>{typeLabel(t.findingType)}</dd>
        <dt>Severidad</dt><dd>{SEVERITY_LABEL[t.severity]}</dd>
        <dt>Estado</dt><dd>{t.resolved ? 'Resuelto' : 'Abierto'}</dd>
        {t.path ? (<><dt>Archivo</dt><dd>{t.path}{t.line ? `:${t.line}` : ''}</dd></>) : null}
        {pr ? (<><dt>Pull request</dt><dd>{pr.title} ({PR_STATE_LABEL[pr.state]}, autor {pr.author})</dd></>) : null}
      </dl>
      {prUrl ? (
        <p>
          <a href={prUrl} target="_blank" rel="noopener noreferrer">Ver PR en GitHub</a>
        </p>
      ) : null}
      {approximate ? (
        <p className="notice" role="note">
          Asociación aproximada: los comentarios de conversación se asignan al hilo por orden cronológico y pueden no corresponder exactamente.
        </p>
      ) : null}
      <ol className="conversation" aria-label="Conversación">
        {row.comments.map((c) => {
          const url = safeUrl(c.url);
          return (
            <li key={c.githubId} className={`comment role-${c.role}`}>
              <header>
                <strong>{c.author}</strong> <span className="muted">({ROLE_LABEL[c.role]})</span>{' '}
                <time dateTime={c.createdAt}>{formatDateTime(c.createdAt)}</time>
                {url ? (
                  <>
                    {' '}
                    <a href={url} target="_blank" rel="noopener noreferrer">Ver comentario en GitHub</a>
                  </>
                ) : null}
              </header>
              {c.deleted ? <p className="muted">Comentario eliminado.</p> : <Markdown>{c.body}</Markdown>}
            </li>
          );
        })}
      </ol>
    </article>
  );
}
