// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import '../test/setup';
import { DataProvider } from '../data/DataProvider';
import { createDemoSource } from '../data/demoSource';
import { ThreadDetail } from './ThreadDetail';
import { setupUi } from './testUtils';
setupUi();
afterEach(() => cleanup());
async function classifiedId(source: ReturnType<typeof createDemoSource>) {
  const row = (await source.listAllThreadRows()).find((r) => r.classification && r.classification.label !== 'question')!;
  return row;
}
describe('ThreadDetail reply type', () => {
  it('shows label, confidence and source but no correction control to viewers', async () => {
    const source = createDemoSource();
    const row = await classifiedId(source);
    render(<DataProvider source={source}><ThreadDetail id={row.thread.id} back="" role="viewer" /></DataProvider>);
    const box = await screen.findByLabelText('Reply type');
    expect(box).toHaveTextContent(`${Math.round(row.classification!.confidence * 100)}% confidence`);
    expect(box).toHaveTextContent('AI');
    expect(screen.queryByLabelText('Change reply label')).toBeNull();
  });
  it('explains that a correction stays in FindingTrail', async () => {
    const source = createDemoSource();
    const row = await classifiedId(source);
    render(<DataProvider source={source}><ThreadDetail id={row.thread.id} back="" role="admin" /></DataProvider>);
    expect(await screen.findByText(/Nothing is changed on GitHub, and the AI will not overwrite it/)).toBeInTheDocument();
  });
  it('shows no label control on a thread without a developer reply', async () => {
    const source = createDemoSource();
    const row = (await source.listAllThreadRows()).find((r) => !r.comments.some((c) => c.role === 'dev') && !r.classification)!;
    render(<DataProvider source={source}><ThreadDetail id={row.thread.id} back="" role="admin" /></DataProvider>);
    await screen.findByRole('heading', { level: 2 });
    expect(screen.queryByLabelText('Change reply label')).toBeNull();
    expect(screen.queryByLabelText('Reply type')).toBeNull();
  });
  it('lets an admin correct it and refreshes the label and source', async () => {
    const source = createDemoSource();
    const row = await classifiedId(source);
    render(<DataProvider source={source}><ThreadDetail id={row.thread.id} back="" role="admin" /></DataProvider>);
    await userEvent.selectOptions(await screen.findByLabelText('Change reply label'), 'question');
    await waitFor(() => expect(screen.getByLabelText('Reply type')).toHaveTextContent('Admin'));
    expect(screen.getByLabelText('Reply type')).toHaveTextContent('Question');
    expect(screen.getByLabelText('Reply type')).toHaveTextContent('100% confidence');
  });
});
