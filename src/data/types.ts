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
  /** true for conversation threads: the comment-to-thread association is approximate. */
  approximate: boolean;
}
/** Export result: local CSV (demo) or a short-lived presigned URL (Amplify). */
export type ExportResult =
  | { kind: 'download'; filename: string; csv: string }
  | { kind: 'url'; url: string; expiresInSeconds: number };

export interface AppSettings {
  demoMode: boolean;
}
/** Single contract used by the UI and the tests; implemented by demoSource and amplifySource. */
export interface DataSource {
  readonly mode: DataMode;
  listRepos(): Promise<string[]>;
  listThreadRows(filters: ThreadFilters, page: PageRequest): Promise<Page<ThreadRow>>;
  /** All rows matching the filters (dashboard and export). */
  listAllThreadRows(filters?: ThreadFilters): Promise<ThreadRow[]>;
  getThread(id: string): Promise<ThreadDetail | null>;
  getSnapshots(filters: ThreadFilters): Promise<MetricsSnapshot[]>;
  getAppConfig(): Promise<AppSettings>;
  /** Exports the threads matching the active filters (R8). */
  exportCsv(filters: ThreadFilters): Promise<ExportResult>;
}
