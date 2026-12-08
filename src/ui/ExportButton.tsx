import { useState } from 'react';
import type { ThreadFilters } from '@aikido-insights/domain';
import { useDataSource } from '../data/DataProvider';

function downloadBlob(filename: string, csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

type State = { status: 'idle' } | { status: 'loading' } | { status: 'error' } | { status: 'done'; minutes: number | null };

/** Exporta con los filtros activos. Demo: descarga local. Amplify: abre la URL prefirmada (vence en 5 min). */
export function ExportButton({ filters }: { filters: ThreadFilters }) {
  const source = useDataSource();
  const [state, setState] = useState<State>({ status: 'idle' });
  async function run() {
    setState({ status: 'loading' });
    try {
      const result = await source.exportCsv(filters);
      if (result.kind === 'download') {
        downloadBlob(result.filename, result.csv);
        setState({ status: 'done', minutes: null });
      } else {
        window.open(result.url, '_blank', 'noopener,noreferrer');
        setState({ status: 'done', minutes: Math.round(result.expiresInSeconds / 60) });
      }
    } catch {
      setState({ status: 'error' });
    }
  }
  return (
    <div className="export">
      <button type="button" onClick={run} disabled={state.status === 'loading'}>
        {state.status === 'loading' ? 'Exportando…' : 'Exportar CSV'}
      </button>
      {state.status === 'error' && <p role="alert">No se pudo exportar. Inténtalo de nuevo.</p>}
      {state.status === 'done' && (
        <p role="status">
          {state.minutes === null
            ? 'Exportación descargada.'
            : `Exportación lista. El enlace de descarga expira en ${state.minutes} minutos.`}
        </p>
      )}
    </div>
  );
}
