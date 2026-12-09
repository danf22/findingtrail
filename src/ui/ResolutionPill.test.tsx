// @vitest-environment jsdom
import '../test/setup';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ResolutionPill } from './ResolutionPill';
afterEach(() => cleanup());
describe('ResolutionPill', () => {
  it('shows Not resolvable for conversation threads, never Open', () => {
    render(<ResolutionPill thread={{ kind: 'conversation', resolved: false }} />);
    expect(screen.getByText('Not resolvable')).toBeInTheDocument();
    expect(screen.queryByText('Open')).toBeNull();
  });
  it('shows Open and Resolved for inline threads', () => {
    render(<><ResolutionPill thread={{ kind: 'inline', resolved: false }} /><ResolutionPill thread={{ kind: 'inline', resolved: true }} /></>);
    expect(screen.getByText('Open')).toBeInTheDocument();
    expect(screen.getByText('Resolved')).toBeInTheDocument();
  });
});
