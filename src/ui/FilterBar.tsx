import type { ReactNode } from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import { CODE_HOSTS, isReplyLabel, type CodeHost, type ThreadFilters } from '@findingtrail/domain';
import { CloseIcon, SearchIcon, SlidersIcon } from './icons';
import { CLASSIFICATION_LABEL, PR_STATE_LABEL, SEVERITIES, SEVERITY_LABEL, TOOL_LABEL, toolLabel, typeLabel } from './labels';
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
  if (f.host) chips.push({ key: 'host', label: `Source: ${HOST_LABEL[f.host]}` });
  if (f.from) chips.push({ key: 'from', label: `From: ${f.from}` });
  if (f.to) chips.push({ key: 'to', label: `To: ${f.to}` });
  if (f.type) chips.push({ key: 'type', label: `Type: ${typeLabel(f.type)}` });
  if (f.severity) chips.push({ key: 'severity', label: `Severity: ${SEVERITY_LABEL[f.severity] ?? f.severity}` });
  if (f.resolved !== undefined) chips.push({ key: 'resolved', label: `Resolution: ${yesNo(f.resolved, 'Resolved', 'Open')}` });
  if (f.hasDevReply !== undefined) chips.push({ key: 'hasDevReply', label: `Dev reply: ${yesNo(f.hasDevReply, 'With reply', 'No reply')}` });
  if (f.prAuthor) chips.push({ key: 'prAuthor', label: `PR author: ${f.prAuthor}` });
  if (f.devResponder) chips.push({ key: 'devResponder', label: `Responding dev: ${f.devResponder}` });
  if (f.prState) chips.push({ key: 'prState', label: `PR state: ${PR_STATE_LABEL[f.prState]}` });
  if (f.classification) chips.push({ key: 'classification', label: `Reply type: ${CLASSIFICATION_LABEL[f.classification]}` });
  if (f.text) chips.push({ key: 'text', label: `Search: ${f.text}` });
  return chips;
}
const MORE_KEYS: (keyof ThreadFilters)[] = ['repo', 'type', 'from', 'to', 'prAuthor', 'devResponder', 'prState', 'classification'];
const TOOLS = Object.keys(TOOL_LABEL);
const HOST_LABEL: Record<CodeHost, string> = { github: 'GitHub', gitlab: 'GitLab' };

function Seg({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="qf" role="group" aria-label={label}>
      <span className="qf-label" aria-hidden="true">{label}</span>
      {children}
    </div>
  );
}

function Quick({ on, onClick, className = '', children }: { on: boolean; onClick: () => void; className?: string; children: ReactNode }) {
  return (
    <button type="button" className={`qchip ${className}`} aria-pressed={on} onClick={onClick}>
      {children}
    </button>
  );
}

/** Command bar: search, quick filter chips, a "More filters" panel and the active filters as removable chips. */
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
  const [more, setMore] = useState(false);
  const moreId = useId();
  const moreBtn = useRef<HTMLButtonElement>(null);
  const moreCount = MORE_KEYS.filter((k) => filters[k] !== undefined).length;
  const chips = activeChips(filters);
  const toggle = <K extends keyof ThreadFilters>(key: K, value: ThreadFilters[K]) =>
    set({ [key]: filters[key] === value ? undefined : value } as Partial<ThreadFilters>);
  return (
    <div className="cmdbar" onKeyDown={(e) => {
      if (e.key === 'Escape' && more) {
        setMore(false);
        moreBtn.current?.focus();
      }
    }}>
      <form className="cmd-main" role="search" aria-label="Filters" onSubmit={(e) => e.preventDefault()}>
        <label className="cmd-search">
          <SearchIcon size={18} />
          <input type="search" aria-label="Search text" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search comments, paths and PRs" />
        </label>
        <button
          type="button"
          ref={moreBtn}
          className="cmd-more"
          aria-expanded={more}
          aria-controls={moreId}
          onClick={() => setMore((v) => !v)}
        >
          <SlidersIcon />
          More filters
          {moreCount > 0 ? <span className="cmd-count num" aria-label={`${moreCount} active`}>{moreCount}</span> : null}
        </button>
      </form>
      <div className="quick">
        <Seg label="Severity">
          {SEVERITIES.map((s) => (
            <Quick key={s} on={filters.severity === s} onClick={() => toggle('severity', s)} className={`q-sev sev-dot-${s}`}>{SEVERITY_LABEL[s]}</Quick>
          ))}
        </Seg>
        <Seg label="Tool">
          {TOOLS.map((t) => (
            <Quick key={t} on={filters.tool === t} onClick={() => toggle('tool', t)} className={`q-tool tool-${t}`}>{toolLabel(t)}</Quick>
          ))}
        </Seg>
        <Seg label="Source">
          {CODE_HOSTS.map((h) => (
            <Quick key={h} on={filters.host === h} onClick={() => toggle('host', h)} className={`q-host host-${h}`}>{HOST_LABEL[h]}</Quick>
          ))}
        </Seg>
        <Seg label="Status">
          <Quick on={filters.resolved === false} onClick={() => toggle('resolved', false)}>Open</Quick>
          <Quick on={filters.resolved === true} onClick={() => toggle('resolved', true)}>Resolved</Quick>
        </Seg>
        <Seg label="Reply">
          <Quick on={filters.hasDevReply === true} onClick={() => toggle('hasDevReply', true)}>With reply</Quick>
          <Quick on={filters.hasDevReply === false} onClick={() => toggle('hasDevReply', false)}>No reply</Quick>
        </Seg>
      </div>
      {more ? (
        <div id={moreId} className="more-panel" role="region" aria-label="More filters">
          <label>
            Repository
            <select value={filters.repo ?? ''} onChange={(e) => set({ repo: e.target.value || undefined })}>
              <option value="">All</option>
              {options.repos.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>
          <label>
            Finding type
            <select value={filters.type ?? ''} onChange={(e) => set({ type: e.target.value || undefined })}>
              <option value="">All</option>
              {options.types.map((t) => <option key={t} value={t}>{typeLabel(t)}</option>)}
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
            PR author
            <select value={filters.prAuthor ?? ''} onChange={(e) => set({ prAuthor: e.target.value || undefined })}>
              <option value="">All</option>
              {options.prAuthors.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </label>
          <label>
            Responding dev
            <select value={filters.devResponder ?? ''} onChange={(e) => set({ devResponder: e.target.value || undefined })}>
              <option value="">All</option>
              {options.devs.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </label>
          <label>
            PR state
            <select value={filters.prState ?? ''} onChange={(e) => set({ prState: (e.target.value || undefined) as ThreadFilters['prState'] })}>
              <option value="">All</option>
              {Object.entries(PR_STATE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label>
            Reply type
            <select value={filters.classification ?? ''} onChange={(e) => set({ classification: isReplyLabel(e.target.value) ? e.target.value : undefined })}>
              <option value="">All</option>
              {Object.entries(CLASSIFICATION_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
        </div>
      ) : null}
      {chips.length > 0 ? (
        <div className="chips" role="group" aria-label="Active filters">
          {chips.map((c) => (
            <span key={c.key} className="chip">
              {c.label}
              <button type="button" aria-label={`Remove filter ${c.label}`} onClick={() => set({ [c.key]: undefined })}><CloseIcon size={12} /></button>
            </span>
          ))}
          <button type="button" className="link-button" onClick={() => onChange({})}>Clear all</button>
        </div>
      ) : null}
    </div>
  );
}
