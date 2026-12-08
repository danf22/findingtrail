import { datasetToRows, generateDemoDataset, type DemoOptions } from '@aikido-insights/domain';
import { createDataSource } from './createDataSource';
import type { DataSource } from './types';
/** Origen en memoria con datos sintéticos; no necesita credenciales. */
export function createDemoSource(options: DemoOptions = {}): DataSource {
  const ds = generateDemoDataset(options);
  const rows = datasetToRows(ds);
  return createDataSource({
    mode: 'demo',
    loadRows: async () => rows,
    loadSnapshots: async () => [],
    loadAppConfig: async () => ({ demoMode: true }),
  });
}
