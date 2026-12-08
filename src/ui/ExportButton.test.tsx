// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAmplifySource } from '../data/amplifySource';
import { createDemoSource } from '../data/demoSource';
import { fakeAmplifyClient } from '../data/fakeClient';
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
  it('Amplify mode: opens the presigned URL and mentions the 5 minutes', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const source = sourceFromRows(demoRows, {
      exportCsv: async () => ({ kind: 'url', url: 'https://s3.example/x.csv', expiresInSeconds: 300 }),
    });
    renderApp(source);
    await userEvent.click(await screen.findByRole('button', { name: 'Export CSV' }));
    await waitFor(() => expect(open).toHaveBeenCalledWith('https://s3.example/x.csv', '_blank', 'noopener,noreferrer'));
    expect(await screen.findByText(/expires in 5 minutes/)).toBeInTheDocument();
  });
});

describe('amplifySource.exportCsv', () => {
  it('invokes the query with the serialized filters', async () => {
    const exportCsv = vi.fn(async (_a: { filters: string }) => ({
      data: JSON.stringify({ url: 'https://s3.example/y.csv', expiresInSeconds: 300, rows: 2 }),
    }));
    const source = createAmplifySource(fakeAmplifyClient(dataset, { exportCsv }));
    const res = await source.exportCsv({ severity: 'high', resolved: false });
    expect(exportCsv).toHaveBeenCalledWith({ filters: '{"severity":"high","resolved":false}' });
    expect(res).toEqual({ kind: 'url', url: 'https://s3.example/y.csv', expiresInSeconds: 300 });
  });
  it('throws if the query fails', async () => {
    const source = createAmplifySource(fakeAmplifyClient(dataset, { exportCsv: async () => ({ data: null, errors: [{}] }) }));
    await expect(source.exportCsv({})).rejects.toThrow();
  });
});
