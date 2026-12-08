import { useEffect, useState } from 'react';
import type { Severity, ThreadFilters } from '@aikido-insights/domain';
import { PR_STATE_LABEL, SEVERITIES, SEVERITY_LABEL, typeLabel } from './labels';
export interface FilterOptions {
  repos: string[];
  types: string[];
  prAuthors: string[];
  devs: string[];
}
const tri = (v: boolean | undefined) => (v === undefined ? '' : v ? 'si' : 'no');
const fromTri = (v: string) => (v === '' ? undefined : v === 'si');
export function FilterBar({
  filters,
  options,
  onChange,
}: {
  filters: ThreadFilters;
  options: FilterOptions;
  onChange: (f: ThreadFilters) => void;
}) {
  const set = (patch: Partial<ThreadFilters>) => {
    const next = { ...filters, ...patch };
    for (const k of Object.keys(next) as (keyof ThreadFilters)[]) if (next[k] === undefined || next[k] === '') delete next[k];
    onChange(next);
  };
  const [text, setText] = useState(filters.text ?? '');
  useEffect(() => setText(filters.text ?? ''), [filters.text]);
  useEffect(() => {
    if (text === (filters.text ?? '')) return;
    const id = setTimeout(() => set({ text: text || undefined }), 250);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  return (
    <form className="filters" aria-label="Filtros" onSubmit={(e) => e.preventDefault()}>
      <label>
        Repositorio
        <select value={filters.repo ?? ''} onChange={(e) => set({ repo: e.target.value || undefined })}>
          <option value="">Todos</option>
          {options.repos.map((r) => (
            <option key={r} value={r}>{r}</option>
          ))}
        </select>
      </label>
      <label>
        Desde
        <input type="date" value={filters.from ?? ''} onChange={(e) => set({ from: e.target.value || undefined })} />
      </label>
      <label>
        Hasta
        <input type="date" value={filters.to ?? ''} onChange={(e) => set({ to: e.target.value || undefined })} />
      </label>
      <label>
        Tipo de hallazgo
        <select value={filters.type ?? ''} onChange={(e) => set({ type: e.target.value || undefined })}>
          <option value="">Todos</option>
          {options.types.map((t) => (
            <option key={t} value={t}>{typeLabel(t)}</option>
          ))}
        </select>
      </label>
      <label>
        Severidad
        <select value={filters.severity ?? ''} onChange={(e) => set({ severity: (e.target.value || undefined) as Severity | undefined })}>
          <option value="">Todas</option>
          {SEVERITIES.map((s) => (
            <option key={s} value={s}>{SEVERITY_LABEL[s]}</option>
          ))}
        </select>
      </label>
      <label>
        Resolución
        <select value={tri(filters.resolved)} onChange={(e) => set({ resolved: fromTri(e.target.value) })}>
          <option value="">Todos</option>
          <option value="si">Resueltos</option>
          <option value="no">Abiertos</option>
        </select>
      </label>
      <label>
        Respuesta de dev
        <select value={tri(filters.hasDevReply)} onChange={(e) => set({ hasDevReply: fromTri(e.target.value) })}>
          <option value="">Todos</option>
          <option value="si">Con respuesta</option>
          <option value="no">Sin respuesta</option>
        </select>
      </label>
      <label>
        Autor del PR
        <select value={filters.prAuthor ?? ''} onChange={(e) => set({ prAuthor: e.target.value || undefined })}>
          <option value="">Todos</option>
          {options.prAuthors.map((a) => (
            <option key={a} value={a}>{a}</option>
          ))}
        </select>
      </label>
      <label>
        Dev que respondió
        <select value={filters.devResponder ?? ''} onChange={(e) => set({ devResponder: e.target.value || undefined })}>
          <option value="">Todos</option>
          {options.devs.map((a) => (
            <option key={a} value={a}>{a}</option>
          ))}
        </select>
      </label>
      <label>
        Estado del PR
        <select
          value={filters.prState ?? ''}
          onChange={(e) => set({ prState: (e.target.value || undefined) as ThreadFilters['prState'] })}
        >
          <option value="">Todos</option>
          {Object.entries(PR_STATE_LABEL).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
      </label>
      <label className="filters-text">
        Buscar texto
        <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Buscar en comentarios, rutas y PR" />
      </label>
      <button type="button" onClick={() => onChange({})}>Limpiar filtros</button>
    </form>
  );
}
