// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ChatMarkdown, chatAppHref } from './ChatMarkdown';
afterEach(() => {
  cleanup();
  window.location.hash = '';
});
describe('ChatMarkdown links', () => {
  it('opens the explorer for an older Metrics link with thread filters', () => {
    render(<ChatMarkdown>{'[View the 39 resolved findings](#/metrics?tool=aikido&resolved=1&classification=fixed)'}</ChatMarkdown>);
    const link = screen.getByRole('link', { name: 'View the 39 resolved findings' });
    expect(link.getAttribute('href')).toBe('#/?tool=aikido&resolved=1&classification=fixed');
    fireEvent.click(link);
    expect(window.location.hash).toBe('#/?tool=aikido&resolved=1&classification=fixed');
  });
  it('keeps Metrics links with only repo and dates, and saved-dashboard links', () => {
    expect(chatAppHref('#/metrics?repo=o%2Fr')).toBe('#/metrics?repo=o%2Fr');
    expect(chatAppHref('#/metrics?board=mine')).toBe('#/metrics?board=mine');
  });
});
describe('ChatMarkdown tables', () => {
  const answer = [
    'There are **232 open findings** in total. The repositories with the most are:',
    '',
    '| Repository | Open findings |',
    '|---|---:|',
    '| m0n7i-Labs/insecure-java-app | **102** |',
    '| Aikido-demo-apps/vulnerable-demo-app-1 | 29 |',
    '| demo-org/web-portal | 24 |',
  ].join('\n');
  it('renders a GFM table instead of pipe text', () => {
    const { container } = render(<ChatMarkdown>{answer}</ChatMarkdown>);
    expect(screen.getByRole('region', { name: 'Table' })).toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(4);
    expect(screen.getByRole('columnheader', { name: 'Open findings' })).toBeInTheDocument();
    expect(container.textContent).not.toContain('|---');
  });
  it('marks numeric columns with a bar relative to the largest value', () => {
    const { container } = render(<ChatMarkdown>{answer}</ChatMarkdown>);
    const nums = [...container.querySelectorAll('td.num')] as HTMLElement[];
    expect(nums.map((td) => td.textContent)).toEqual(['102', '29', '24']);
    expect(nums.map((td) => td.style.getPropertyValue('--bar'))).toEqual(['100%', '28%', '24%']);
    expect(container.querySelectorAll('td:first-child.num')).toHaveLength(0);
  });
  it('leaves text columns and mixed columns unmarked', () => {
    const { container } = render(<ChatMarkdown>{'| Tool | Rate |\n|---|---|\n| Aikido | 32.8% |\n| Wiz | n/a |'}</ChatMarkdown>);
    expect(container.querySelectorAll('td.num')).toHaveLength(0);
  });
});
