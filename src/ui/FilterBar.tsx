import { useEffect, useState } from 'react';
import type { Severity, ThreadFilters } from '@aikido-insights/domain';
import { PR_STATE_LABEL, SEVERITIES, SEVERITY_LABEL, toolLabel, typeLabel } from './labels';
export interface FilterOptions {
  repos: string[];
  tools: string[];
  types: string[];
  prAuthors: string[];
  devs: string[];
}
const tri = (v: boolean | undefined) => (v === undefined ? '' : v ? 'yes' : 'no');
const fromTri = (v: string) => (v === '' ? undefined : v === 'yes');
const yesNo = (v: boolean | undefined, yes: string, no: string) => (v ? yes : no);
function activeChips(f: ThreadFilters): { key: keyof ThreadFilters; label: string }[] {
  const chips: { key: keyof ThreadFilters; label: string }[] = [];
  if (f.repo) chips.push({ key: 'repo', label: `Repository: ${f.repo}` });
  if (f.tool) chips.push({ key: 'tool', label: `Tool: ${toolLabel(f.tool)}` });
  if (f.from) chips.push({ key: 'from', label: `From: ${f.from}` });
  if (f.to) chips.push({ key: 'to', label: `To: ${f.to}` });
  if (f.type) chips.push({ key: 'type', label: `Type: ${typeLabel(f.type)}` });
  if (f.severity) chips.push({ key: 'severity', label: `Severity: ${SEVERITY_LABEL[f.severity] ?? f.severity}` });
  if (f.resolved !== undefined) chips.push({ key: 'resolved', label: `Resolution: ${yesNo(f.resolved, 'Resolved', 'Open')}` });
  if (f.hasDevReply !== undefined) chips.push({ key: 'hasDevReply', label: `Dev reply: ${yesNo(f.hasDevReply, 'With reply', 'No reply')}` });
  if (f.prAuthor) chips.push({ key: 'prAuthor', label: `PR author: ${f.prAuthor}` });
  if (f.devResponder) chips.push({ key: 'devResponder', label: `Responding dev: ${f.devResponder}` });
  if (f.prState) chips.push({ key: 'prState', label: `PR state: ${PR_STATE_LABEL[f.prState]}` });
  if (f.text) chips.push({ key: 'text', label: `Search: ${f.text}` });
  return chips;
}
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
  const chips = activeChips(filters);
  return (
    <div className="filters-card">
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
        Tool
        <select value={filters.tool ?? ''} onChange={(e) => set({ tool: e.target.value || undefined })}>
          <option value="">All</option>
          {options.tools.map((t) => (
            <option key={t} value={t}>{toolLabel(t)}</option>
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
    </form>
    {chips.length > 0 ? (
      <div className="chips" role="group" aria-label="Active filters">
        {chips.map((c) => (
          <span key={c.key} className="chip">
            {c.label}
            <button type="button" aria-label={`Remove filter ${c.label}`} onClick={() => set({ [c.key]: undefined })}>×</button>
          </span>
        ))}
        <button type="button" className="link-button" onClick={() => onChange({})}>Clear all</button>
      </div>
    ) : null}
    </div>
  );
}
