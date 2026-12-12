// @vitest-environment jsdom
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../test/setup';
import { createDemoSource } from '../data/demoSource';
import { parseHash, reportHref } from './router';
import { renderApp } from './testUtils';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Executive report', () => {
  it('has its own route and keeps the scope in the link', () => {
    expect(parseHash(reportHref({ repo: 'a/b', from: '2026-01-01' }))).toEqual({ name: 'report', filters: { repo: 'a/b', from: '2026-01-01' } });
  });
  it('is linked from Insights and shows the key numbers, the cost estimate, the scorecard and the risks', async () => {
    renderApp(createDemoSource(), '#/insights');
    await userEvent.click(await screen.findByRole('link', { name: 'Executive report (PDF) →' }));
    const page = await screen.findByRole('article');
    const kpis = within(page).getByRole('region', { name: 'Key numbers' });
    expect(kpis).toHaveTextContent('Findings');
    expect(kpis).toHaveTextContent(/Time lost to false positives[\d.]+ h\$[\d,]+ \(estimate\)/);
    expect(within(page).getByRole('region', { name: 'Scanner scorecard' })).toHaveTextContent('Aikido');
    expect(within(page).getByRole('region', { name: 'Summary' })).toHaveTextContent('Sample analysis');
    expect(within(page).getByRole('region', { name: 'Oldest open findings' }).querySelectorAll('tr').length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'Insights' })).toHaveAttribute('aria-current', 'page');
  });
  it('Download PDF opens the print dialog, which always prints the light theme', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {
      window.dispatchEvent(new Event('beforeprint'));
      expect(document.documentElement.dataset.theme).toBe('light');
      window.dispatchEvent(new Event('afterprint'));
    });
    window.localStorage.setItem('aikido-theme', 'dark');
    renderApp(createDemoSource(), '#/report');
    expect(document.documentElement.dataset.theme).toBe('dark');
    await userEvent.click(await screen.findByRole('button', { name: 'Download PDF' }));
    expect(print).toHaveBeenCalledOnce();
    expect(document.documentElement.dataset.theme).toBe('dark');
    window.localStorage.removeItem('aikido-theme');
  });
});
