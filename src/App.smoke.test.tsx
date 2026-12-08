// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { aggregateSnapshots, applyFilters, buildSnapshots } from '@aikido-insights/domain';
import { createDemoSource } from './data/demoSource';
import { demoRows, renderApp, setupUi } from './ui/testUtils';
setupUi();

describe('smoke de punta a punta en modo demo (sin credenciales)', () => {
  it('lista → filtro → detalle → dashboard → drill-down → export', async () => {
    const blobs: Blob[] = [];
    URL.createObjectURL = vi.fn((b: Blob) => (blobs.push(b), 'blob:smoke'));
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    renderApp(createDemoSource());
    // Lista
    expect(await screen.findByText(`${demoRows.length} hilos`)).toBeInTheDocument();
    expect(screen.getByText('Modo demo local (datos sintéticos)')).toBeInTheDocument();

    // Filtro
    await userEvent.selectOptions(screen.getByLabelText('Severidad'), 'critica');
    const crit = demoRows.filter((r) => r.thread.severity === 'critica').length;
    expect(await screen.findByText(`${crit} hilos`)).toBeInTheDocument();

    // Detalle y vuelta
    await userEvent.click(screen.getAllByRole('link', { name: /^Abrir hilo/ })[0]);
    expect(await screen.findByRole('list', { name: 'Conversación' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: /Volver a la lista/ }));
    expect(await screen.findByText(`${crit} hilos`)).toBeInTheDocument();

    // Dashboard y drill-down
    await userEvent.click(screen.getByRole('link', { name: 'Métricas' }));
    const agg = aggregateSnapshots(buildSnapshots(demoRows.map((r) => r.thread)), {});
    const sev = await screen.findByRole('region', { name: 'Por severidad' });
    const top = agg.bySeverity[0];
    await userEvent.click(within(sev).getByRole('link', { name: new RegExp(`: ${top.count}$`) }));
    expect(await screen.findByText(`${applyFilters(demoRows, top.drillDown).length} hilos`)).toBeInTheDocument();

    // Export con los filtros del drill-down
    await userEvent.click(screen.getByRole('button', { name: 'Exportar CSV' }));
    expect(await screen.findByText('Exportación descargada.')).toBeInTheDocument();
    expect(blobs).toHaveLength(1);
    expect(blobs[0].size).toBeGreaterThan(100);
  });
});
