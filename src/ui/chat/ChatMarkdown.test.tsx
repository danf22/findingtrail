// @vitest-environment jsdom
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
