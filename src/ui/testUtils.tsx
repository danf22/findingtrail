import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';
import '../test/setup';
import { datasetToRows, generateDemoDataset, type ThreadRow } from '@aikido-insights/domain';
import App from '../App';
import { createDataSource } from '../data/createDataSource';
import { DataProvider } from '../data/DataProvider';
import type { DataSource } from '../data/types';
export const dataset = generateDemoDataset();
export const demoRows = datasetToRows(dataset);
export function sourceFromRows(rows: ThreadRow[], over: Partial<DataSource> = {}): DataSource {
  return { ...createDataSource({
    mode: 'demo',
    loadRows: async () => rows,
    loadSnapshots: async () => [],
    loadAppConfig: async () => ({ demoMode: true }),
  }), ...over };
}
export function setupUi() {
  beforeEach(() => {
    window.location.hash = '#/';
  });
  afterEach(() => cleanup());
}
export function renderApp(source: DataSource, hash = '#/') {
  window.location.hash = hash;
  return render(
    <DataProvider source={source}>
      <App />
    </DataProvider>,
  );
}
