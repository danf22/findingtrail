import { useEffect, useState } from 'react';
import type { Severity, ThreadFilters } from '@aikido-insights/domain';
import { PR_STATE_LABEL, SEVERITIES, SEVERITY_LABEL, typeLabel } from './labels';
export interface FilterOptions {
  repos: string[];
  types: string[];
  prAuthors: string[];
  devs: string[];
}
const tri = (v: boolean | undefined) => (v === undefined ? '' : v ? 'yes' : 'no');
const fromTri = (v: string) => (v === '' ? undefined : v === 'yes');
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
    <form className="filters" aria-label="Filters" onSubmit={(e) => e.preventDefault()}>
      <label>
        Repository
        <select value={filters.repo ?? ''} onChange={(e) => set({ repo: e.target.value || undefined })}>
          <option value="">All</option>
          {options.repos.map((r) => (
            <option key={r} value={r}>{r}</option>
          ))}
        </select>
      </label>
      <label>
        From
        <input type="date" value={filters.from ?? ''} onChange={(e) => set({ from: e.target.value || undefined })} />
      </label>
      <label>
        To
        <input type="date" value={filters.to ?? ''} onChange={(e) => set({ to: e.target.value || undefined })} />
      </label>
      <label>
        Finding type
        <select value={filters.type ?? ''} onChange={(e) => set({ type: e.target.value || undefined })}>
          <option value="">All</option>
          {options.types.map((t) => (
            <option key={t} value={t}>{typeLabel(t)}</option>
          ))}
        </select>
      </label>
      <label>
        Severity
        <select value={filters.severity ?? ''} onChange={(e) => set({ severity: (e.target.value || undefined) as Severity | undefined })}>
          <option value="">All</option>
          {SEVERITIES.map((s) => (
            <option key={s} value={s}>{SEVERITY_LABEL[s]}</option>
          ))}
        </select>
      </label>
      <label>
        Resolution
        <select value={tri(filters.resolved)} onChange={(e) => set({ resolved: fromTri(e.target.value) })}>
          <option value="">All</option>
          <option value="yes">Resolved</option>
          <option value="no">Open</option>
        </select>
      </label>
      <label>
        Dev reply
        <select value={tri(filters.hasDevReply)} onChange={(e) => set({ hasDevReply: fromTri(e.target.value) })}>
          <option value="">All</option>
          <option value="yes">With reply</option>
          <option value="no">No reply</option>
        </select>
      </label>
      <label>
        PR author
        <select value={filters.prAuthor ?? ''} onChange={(e) => set({ prAuthor: e.target.value || undefined })}>
          <option value="">All</option>
          {options.prAuthors.map((a) => (
            <option key={a} value={a}>{a}</option>
          ))}
        </select>
      </label>
      <label>
        Responding dev
        <select value={filters.devResponder ?? ''} onChange={(e) => set({ devResponder: e.target.value || undefined })}>
          <option value="">All</option>
          {options.devs.map((a) => (
            <option key={a} value={a}>{a}</option>
          ))}
        </select>
      </label>
      <label>
        PR state
        <select
          value={filters.prState ?? ''}
          onChange={(e) => set({ prState: (e.target.value || undefined) as ThreadFilters['prState'] })}
        >
          <option value="">All</option>
          {Object.entries(PR_STATE_LABEL).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
      </label>
      <label className="filters-text">
        Search text
        <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search comments, paths and PRs" />
      </label>
      <button type="button" onClick={() => onChange({})}>Clear filters</button>
    </form>
  );
}
