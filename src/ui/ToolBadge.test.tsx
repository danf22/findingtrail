// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ToolBadge } from './ToolBadge';
describe('ToolBadge', () => {
  it('shows AWS Continuum with its own class', () => {
    render(<ToolBadge tool="continuum" />);
    expect(screen.getByText('AWS Continuum').closest('.tool-badge')).toHaveProperty('className', 'tool-badge tool-continuum');
  });
});
