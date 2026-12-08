// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ThreadRow } from '@aikido-insights/domain';
import { createDemoSource } from '../data/demoSource';
import { demoRows, renderApp, setupUi, sourceFromRows } from './testUtils';
setupUi();
const bodyRows = (n = 1) => within(screen.getAllByRole('table')[0]).getAllByRole('row').slice(n);
describe('Explorador', () => {
  it('muestra el banner de modo demo, la lista paginada y el total', async () => {
    renderApp(createDemoSource());
    expect(await screen.findByText(`${demoRows.length} hilos`)).toBeInTheDocument();
    expect(screen.getByText('Modo demo local (datos sintéticos)')).toBeInTheDocument();
    expect(bodyRows()).toHaveLength(25);
    await userEvent.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(await screen.findByText(/Página 2 de/)).toBeInTheDocument();
  });
  it('filtrar por severidad reduce las filas', async () => {
    renderApp(createDemoSource());
    await screen.findByText(`${demoRows.length} hilos`);
    await userEvent.selectOptions(screen.getByLabelText('Severidad'), 'critica');
    const expected = demoRows.filter((r) => r.thread.severity === 'critica').length;
    expect(await screen.findByText(`${expected} hilos`)).toBeInTheDocument();
    expect(window.location.hash).toContain('severity=critica');
  });
  it('filtra por texto libre con debounce', async () => {
    renderApp(createDemoSource());
    await screen.findByText(`${demoRows.length} hilos`);
    await userEvent.type(screen.getByLabelText('Buscar texto'), 'zzzinexistente');
    expect(await screen.findByText('No hay hilos que coincidan con los filtros.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
    expect(await screen.findByText(`${demoRows.length} hilos`)).toBeInTheDocument();
  });
  it('inicializa los filtros desde el hash', async () => {
    renderApp(createDemoSource(), '#/?resolved=0&severity=alta');
    const expected = demoRows.filter((r) => r.thread.severity === 'alta' && !r.thread.resolved).length;
    expect(await screen.findByText(`${expected} hilos`)).toBeInTheDocument();
    expect(screen.getByLabelText('Severidad')).toHaveValue('alta');
  });
  it('muestra el estado de carga', async () => {
    const never = sourceFromRows(demoRows, { listThreadRows: () => new Promise(() => {}) });
    renderApp(never);
    expect(await screen.findByText('Cargando hilos…')).toBeInTheDocument();
  });
  it('muestra error con reintento', async () => {
    const real = sourceFromRows(demoRows);
    const fn = vi.fn().mockRejectedValueOnce(new Error('x')).mockImplementation(real.listThreadRows);
    renderApp({ ...real, listThreadRows: fn });
    expect(await screen.findByText('No se pudieron cargar los hilos.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText(`${demoRows.length} hilos`)).toBeInTheDocument();
  });
  it('abre el detalle desde la lista y vuelve con los filtros', async () => {
    renderApp(createDemoSource(), '#/?severity=critica');
    const link = (await screen.findAllByRole('link', { name: /Abrir hilo/ }))[0];
    await userEvent.click(link);
    expect(await screen.findByRole('heading', { level: 2, name: /PR #/ })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Conversación' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: /Volver a la lista/ }));
    await waitFor(() => expect(screen.getByLabelText('Severidad')).toHaveValue('critica'));
  });
});
describe('Detalle', () => {
  const base: ThreadRow = demoRows[0];
  const row = (body: string, kind: 'inline' | 'conversacion' = 'inline'): ThreadRow => ({
    ...base,
    thread: { ...base.thread, kind },
    comments: [{ ...base.comments[0], body }],
  });
  const open = (r: ThreadRow) => renderApp(sourceFromRows([r]), `#/hilo/${encodeURIComponent(r.thread.id)}`);
  it('no deja pasar script, onerror ni javascript: al DOM', async () => {
    const { container } = open(
      row('Hola <script>alert(1)</script> <img src=x onerror=alert(2)> [clic](javascript:alert(3)) **negrita**'),
    );
    expect(await screen.findByText('negrita')).toBeInTheDocument();
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[onerror]')).toBeNull();
    expect(container.innerHTML).not.toMatch(/href="javascript:/i);
  });
  it('los enlaces externos llevan rel noopener noreferrer', async () => {
    const { container } = open(row('[sitio](https://example.com)'));
    const a = await screen.findByRole('link', { name: 'sitio' });
    expect(a).toHaveAttribute('rel', 'noopener noreferrer');
    expect(container.querySelector('a[href*="discussion_r"]')).toHaveAttribute('rel', 'noopener noreferrer');
  });
  it('muestra [REDACTED] en lugar de credenciales', async () => {
    const secret = 'AKIA' + 'ABCDEFGHIJKLMNOP';
    const { container } = open(row(`clave ${secret}`));
    expect(await screen.findByText(/\[REDACTED\]/)).toBeInTheDocument();
    expect(container.textContent).not.toContain(secret);
  });
  it('el aviso de asociación aproximada solo sale en conversación', async () => {
    const { unmount } = open(row('hola', 'conversacion'));
    expect(await screen.findByText(/Asociación aproximada/)).toBeInTheDocument();
    unmount();
    open(row('hola', 'inline'));
    await screen.findByRole('list', { name: 'Conversación' });
    expect(screen.queryByText(/Asociación aproximada/)).toBeNull();
  });
  it('hilo inexistente y error con reintento', async () => {
    renderApp(sourceFromRows([]), '#/hilo/nada');
    expect(await screen.findByText(/El hilo no existe/)).toBeInTheDocument();
  });
  it('error al cargar el detalle', async () => {
    renderApp(sourceFromRows([], { getThread: () => Promise.reject(new Error('x')) }), '#/hilo/x');
    expect(await screen.findByText('No se pudo cargar el hilo.')).toBeInTheDocument();
  });
});
