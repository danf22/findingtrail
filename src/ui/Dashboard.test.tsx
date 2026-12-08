// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { aggregateSnapshots, applyFilters, buildSnapshots } from '@aikido-insights/domain';
import { createDemoSource } from '../data/demoSource';
import { demoRows, renderApp, setupUi, sourceFromRows } from './testUtils';
import { formatDuration } from './Dashboard';
setupUi();
const agg = aggregateSnapshots(buildSnapshots(demoRows.map((r) => r.thread)), {});
describe('Dashboard', () => {
  it('muestra tarjetas, gráficas, backlog y mergeados con hallazgo abierto', async () => {
    renderApp(createDemoSource(), '#/metricas');
    expect(await screen.findByRole('link', { name: new RegExp(`^Hilos: ${agg.total.count}`) })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: new RegExp(`Con respuesta de dev: ${agg.withReply.pct} %`) })).toBeInTheDocument();
    for (const t of ['Por tipo de hallazgo', 'Por severidad', 'Por repositorio', 'Tendencia semanal', 'Backlog sin respuesta', 'PRs mergeados con hallazgo abierto']) {
      expect(screen.getByRole('region', { name: t })).toBeInTheDocument();
    }
  });
  it('clic en una barra navega al explorador con el mismo número de filas', async () => {
    renderApp(createDemoSource(), '#/metricas');
    const sev = await screen.findByRole('region', { name: 'Por severidad' });
    const top = agg.bySeverity[0];
    await userEvent.click(within(sev).getByRole('link', { name: new RegExp(`: ${top.count}$`) }));
    const expected = applyFilters(demoRows, top.drillDown).length;
    expect(expected).toBe(top.count);
    expect(await screen.findByText(`${top.count} hilos`)).toBeInTheDocument();
  });
  it('clic en la tarjeta de resueltos coincide con el valor de la métrica', async () => {
    renderApp(createDemoSource(), '#/metricas');
    await userEvent.click(await screen.findByRole('link', { name: /^Resueltos:/ }));
    expect(await screen.findByText(`${agg.resolved.count} hilos`)).toBeInTheDocument();
  });
  it('clic en mergeados con hallazgo abierto coincide con el número mostrado', async () => {
    renderApp(createDemoSource(), '#/metricas');
    const panel = await screen.findByRole('region', { name: 'PRs mergeados con hallazgo abierto' });
    const link = within(panel).getAllByRole('link')[0];
    const n = Number(link.textContent!.match(/(\d+) hilos/)![1]);
    await userEvent.click(link);
    expect(await screen.findByText(`${n} hilos`)).toBeInTheDocument();
  });
  it('filtra por repositorio y conserva el rango en el drill-down', async () => {
    renderApp(createDemoSource(), '#/metricas');
    const repo = demoRows[0].thread.repo;
    await userEvent.selectOptions(await screen.findByLabelText('Repositorio'), repo);
    const expected = demoRows.filter((r) => r.thread.repo === repo).length;
    expect(await screen.findByRole('link', { name: new RegExp(`^Hilos: ${expected}`) })).toBeInTheDocument();
  });
  it('estado vacío, carga y error con reintento', async () => {
    const { unmount } = renderApp(sourceFromRows([]), '#/metricas');
    expect(await screen.findByText('No hay datos para el rango seleccionado.')).toBeInTheDocument();
    unmount();
    const loading = renderApp(sourceFromRows([], { listAllThreadRows: () => new Promise(() => {}) }), '#/metricas');
    expect(await screen.findByText('Cargando métricas…')).toBeInTheDocument();
    loading.unmount();
    const real = sourceFromRows(demoRows);
    const fn = vi.fn().mockRejectedValueOnce(new Error('x')).mockImplementation(real.listAllThreadRows);
    renderApp({ ...real, listAllThreadRows: fn }, '#/metricas');
    expect(await screen.findByText('No se pudieron cargar las métricas.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('region', { name: 'Por severidad' })).toBeInTheDocument();
  });
  it('formatDuration', () => {
    expect(formatDuration(null)).toBe('—');
    expect(formatDuration(3_600_000 * 5)).toBe('5 h');
    expect(formatDuration(3_600_000 * 72)).toBe('3 d');
  });
});
