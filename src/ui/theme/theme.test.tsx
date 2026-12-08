// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../../test/setup';
import { ThemeProvider } from './ThemeProvider';
import { ThemeToggle } from './ThemeToggle';
function mount() {
  return render(
    <ThemeProvider>
      <ThemeToggle />
    </ThemeProvider>,
  );
}
function mockPrefersDark(dark: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: dark && query.includes('dark'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    onchange: null,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}
beforeEach(() => {
  window.localStorage.clear();
  delete document.documentElement.dataset.theme;
  mockPrefersDark(false);
});
afterEach(cleanup);
describe('theme', () => {
  it('defaults to the OS preference', () => {
    mockPrefersDark(true);
    mount();
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(screen.getByRole('button', { name: 'Switch to light theme' })).toHaveAttribute('aria-pressed', 'true');
  });
  it('toggle flips data-theme and persists the choice', async () => {
    mount();
    expect(document.documentElement.dataset.theme).toBe('light');
    await userEvent.click(screen.getByRole('button', { name: 'Switch to dark theme' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(window.localStorage.getItem('aikido-theme')).toBe('dark');
    await userEvent.click(screen.getByRole('button', { name: 'Switch to light theme' }));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(window.localStorage.getItem('aikido-theme')).toBe('light');
  });
  it('respects a stored value over the OS preference', () => {
    mockPrefersDark(true);
    window.localStorage.setItem('aikido-theme', 'light');
    mount();
    expect(document.documentElement.dataset.theme).toBe('light');
  });
  it('ignores an invalid stored value', () => {
    window.localStorage.setItem('aikido-theme', 'purple');
    mount();
    expect(document.documentElement.dataset.theme).toBe('light');
  });
});
