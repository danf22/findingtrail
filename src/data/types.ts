import type { MetricsSnapshot, ThreadFilters, ThreadRow } from '@aikido-insights/domain';
export type DataMode = 'demo' | 'amplify';
export interface PageRequest {
  /** Base 0. */
  page: number;
  pageSize: number;
}
export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}
export interface ThreadDetail {
  row: ThreadRow;
  /** true en hilos de conversación: la asociación comentario-hilo es aproximada. */
  approximate: boolean;
}
/** Resultado del export: CSV local (demo) o URL prefirmada de corta vida (Amplify). */
export type ExportResult =
  | { kind: 'download'; filename: string; csv: string }
  | { kind: 'url'; url: string; expiresInSeconds: number };

export interface AppSettings {
  demoMode: boolean;
}
/** Contrato único que usan la UI y las pruebas; lo implementan demoSource y amplifySource. */
export interface DataSource {
  readonly mode: DataMode;
  listRepos(): Promise<string[]>;
  listThreadRows(filters: ThreadFilters, page: PageRequest): Promise<Page<ThreadRow>>;
  /** Todas las filas que cumplen los filtros (dashboard y export). */
  listAllThreadRows(filters?: ThreadFilters): Promise<ThreadRow[]>;
  getThread(id: string): Promise<ThreadDetail | null>;
  getSnapshots(filters: ThreadFilters): Promise<MetricsSnapshot[]>;
  getAppConfig(): Promise<AppSettings>;
  /** Exporta los hilos que cumplen los filtros activos (R8). */
  exportCsv(filters: ThreadFilters): Promise<ExportResult>;
}
