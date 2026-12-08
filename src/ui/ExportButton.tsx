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

type State = { status: 'idle' } | { status: 'loading' } | { status: 'error' } | { status: 'done' };

/** Exports with the active filters. Downloads the CSV generated on the client; in backend mode the audit entry is written first. */
export function ExportButton({ filters }: { filters: ThreadFilters }) {
  const source = useDataSource();
  const [state, setState] = useState<State>({ status: 'idle' });
  async function run() {
    setState({ status: 'loading' });
    try {
      const result = await source.exportCsv(filters);
      downloadBlob(result.filename, result.csv);
      setState({ status: 'done' });
    } catch {
      setState({ status: 'error' });
    }
  }
  return (
    <div className="export">
      <button type="button" className="btn-primary" onClick={run} disabled={state.status === 'loading'}>
        {state.status === 'loading' ? 'Exporting…' : 'Export CSV'}
      </button>
      {state.status === 'error' && <p role="alert" className="status-error">Could not export. Try again.</p>}
      {state.status === 'done' && <p role="status" className="status-ok">Export downloaded.</p>}
    </div>
  );
}
