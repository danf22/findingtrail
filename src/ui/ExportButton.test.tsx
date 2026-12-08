// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDemoSource } from '../data/demoSource';
import { dataset, demoRows, renderApp, setupUi, sourceFromRows } from './testUtils';
setupUi();

let blobs: Blob[] = [];
function stubDownload() {
  blobs = [];
  URL.createObjectURL = vi.fn((b: Blob) => (blobs.push(b), 'blob:x'));
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
}
afterEach(() => vi.restoreAllMocks());

describe('ExportButton', () => {
  it('demo mode: exports with the active filters and the Blob starts with a BOM', async () => {
    stubDownload();
    renderApp(createDemoSource(), '#/?severity=critical');
    await userEvent.click(await screen.findByRole('button', { name: 'Export CSV' }));
    expect(await screen.findByText('Export downloaded.')).toBeInTheDocument();
    const text = await new Promise<Uint8Array>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
      reader.readAsArrayBuffer(blobs[0]);
    });
    expect([...text.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const csv = new TextDecoder().decode(text);
    const expected = demoRows
      .filter((r) => r.thread.severity === 'critical')
      .reduce((n, r) => n + r.comments.length, 0);
    expect(csv.split('\r\n').filter(Boolean)).toHaveLength(expected + 1);
  });
  it('shows the error when it fails', async () => {
    const source = sourceFromRows(demoRows, { exportCsv: async () => { throw new Error('x'); } });
    renderApp(source);
    await userEvent.click(await screen.findByRole('button', { name: 'Export CSV' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not export');
  });
});
