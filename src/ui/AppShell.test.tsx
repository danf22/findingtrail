// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import '../test/setup';
import { createDemoSource } from '../data/demoSource';
import { renderApp } from './testUtils';

afterEach(() => cleanup());

describe('App shell', () => {
  it('the logo links to the thread explorer', async () => {
    renderApp(createDemoSource(), '#/insights');
    const logo = await screen.findByRole('link', { name: 'FindingTrail: go to the thread explorer' });
    expect(logo).toHaveAttribute('href', '#/');
    await userEvent.click(logo);
    expect(await screen.findByRole('heading', { name: 'Thread explorer' })).toBeInTheDocument();
  });
});
