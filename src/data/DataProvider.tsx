import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { createDefaultSource } from './index';
import type { DataSource } from './types';
const Ctx = createContext<DataSource | null>(null);
export function useDataSource(): DataSource {
  const s = useContext(Ctx);
  if (!s) throw new Error('useDataSource requiere DataProvider');
  return s;
}
/** Con `source` (pruebas) es síncrono; sin él resuelve el origen por defecto. */
export function DataProvider({ source, children }: { source?: DataSource; children: ReactNode }) {
  const [resolved, setResolved] = useState<DataSource | null>(source ?? null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (source) return;
    let alive = true;
    createDefaultSource().then(
      (s) => alive && setResolved(s),
      () => alive && setError(true),
    );
    return () => {
      alive = false;
    };
  }, [source]);
  if (error) return <p role="alert">No se pudo iniciar la conexión con los datos.</p>;
  if (!resolved) return <p role="status">Cargando…</p>;
  return <Ctx.Provider value={resolved}>{children}</Ctx.Provider>;
}
