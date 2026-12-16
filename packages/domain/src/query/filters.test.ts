import { describe, expect, it } from 'vitest';
import { datasetToRows } from '../demo/rows';
import { generateDemoDataset } from '../demo/generate';
import { applyFilters, searchText } from './filters';
import type { ThreadRow } from './types';
import { filtersFromSearch, filtersToSearch } from './serialize';
const rows = datasetToRows(generateDemoDataset());
describe('applyFilters', () => {
  it('no filters returns everything', () => {
    expect(applyFilters(rows, {})).toHaveLength(rows.length);
  });
  it('repo', () => {
    const repo = rows[0].thread.repo;
    const out = applyFilters(rows, { repo });
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((r) => r.thread.repo === repo)).toBe(true);
  });
  it('inclusive dates', () => {
    const day = rows[5].thread.createdAt.slice(0, 10);
    const out = applyFilters(rows, { from: day, to: day });
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((r) => r.thread.createdAt.startsWith(day))).toBe(true);
    expect(applyFilters(rows, { from: '2999-01-01' })).toHaveLength(0);
  });
  it('type and severity', () => {
    const t = rows[0].thread;
    expect(applyFilters(rows, { type: t.findingType }).every((r) => r.thread.findingType === t.findingType)).toBe(true);
    const sev = applyFilters(rows, { severity: 'critical' });
    expect(sev.length).toBeGreaterThan(0);
    expect(sev.every((r) => r.thread.severity === 'critical')).toBe(true);
  });
  it('resolved and dev reply', () => {
    const open = applyFilters(rows, { resolved: false });
    const done = applyFilters(rows, { resolved: true });
    expect(open.length + done.length).toBe(rows.filter((r) => r.thread.kind !== 'conversation').length);
    const replied = applyFilters(rows, { hasDevReply: true });
    const noReply = applyFilters(rows, { hasDevReply: false });
    expect(replied.length + noReply.length).toBe(rows.length);
    expect(replied.every((r) => r.thread.firstDevReplyAt !== null)).toBe(true);
  });
  it('tool', () => {
    const out = applyFilters(rows, { tool: 'snyk' });
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((r) => r.thread.tool === 'snyk')).toBe(true);
    expect(applyFilters(rows, { tool: 'nope' })).toHaveLength(0);
  });
  it('findingsOnly skips scan_passed and zen_update threads', () => {
    const passed = rows.find((r) => r.thread.findingType === 'scan_passed')!;
    expect(applyFilters([passed], { findingsOnly: true })).toHaveLength(0);
    expect(applyFilters([passed], {})).toHaveLength(1);
  });
  it('host tells GitHub owner/repo from GitLab host/group/project and round-trips in the URL', () => {
    const base = rows[0];
    const gh: ThreadRow = { ...base, thread: { ...base.thread, repo: 'acme/api' } };
    const gl: ThreadRow = { ...base, thread: { ...base.thread, repo: 'gitlab.com/acme/sub/api' } };
    expect(applyFilters([gh, gl], { host: 'gitlab' })).toEqual([gl]);
    expect(applyFilters([gh, gl], { host: 'github' })).toEqual([gh]);
    expect(filtersFromSearch(filtersToSearch({ host: 'gitlab', tool: 'aikido' }))).toEqual({ host: 'gitlab', tool: 'aikido' });
    expect(filtersFromSearch('host=bitbucket')).toEqual({});
  });
  it('unclassified keeps threads with developer reply text and no label', () => {
    const base = rows[0];
    const dev = (id: number, over: Partial<ThreadRow['comments'][number]> = {}) => ({ ...base.comments[0], githubId: id, role: 'dev' as const, deleted: false, body: 'we will fix it', ...over });
    const replied: ThreadRow = { ...base, thread: { ...base.thread, firstDevReplyAt: '2026-01-02T00:00:00Z' }, comments: [dev(1)], classification: null };
    const labelled: ThreadRow = { ...replied, classification: { label: 'fixed', confidence: 1, source: 'ai', modelId: 'm', classifiedAt: null, correctedBy: null, correctedAt: null } };
    const silent: ThreadRow = { ...base, thread: { ...base.thread, firstDevReplyAt: null }, comments: [], classification: null };
    // Stored first_dev_reply_at alone is not enough: no developer comment text means nothing to classify.
    const staleDate: ThreadRow = { ...replied, comments: [dev(2, { role: 'other_bot' })] };
    const deletedReply: ThreadRow = { ...replied, comments: [dev(3, { deleted: true })] };
    expect(applyFilters([replied, labelled, silent, staleDate, deletedReply], { unclassified: true })).toEqual([replied]);
  });
  it('resolution filters exclude conversation threads', () => {
    const conv: ThreadRow = { ...rows[0], thread: { ...rows[0].thread, id: 'x#1:conversation', kind: 'conversation', resolved: false } };
    const all = [...rows, conv];
    expect(applyFilters(all, { resolved: false }).some((r) => r.thread.kind === 'conversation')).toBe(false);
    expect(applyFilters(all, { resolved: true }).some((r) => r.thread.kind === 'conversation')).toBe(false);
    expect(applyFilters(all, {})).toContain(conv);
    const merged = { ...conv, pr: { ...rows[0].pr!, mergedWithOpenFinding: true } };
    expect(applyFilters([merged], { mergedWithOpenFinding: true })).toHaveLength(0);
  });
  it('PR author, PR state and responding dev', () => {
    const author = rows[0].pr!.author;
    expect(applyFilters(rows, { prAuthor: author }).every((r) => r.pr?.author === author)).toBe(true);
    expect(applyFilters(rows, { prState: 'merged' }).every((r) => r.pr?.state === 'merged')).toBe(true);
    const dev = rows.flatMap((r) => r.comments).find((c) => c.role === 'dev')!.author;
    const out = applyFilters(rows, { devResponder: dev });
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((r) => r.comments.some((c) => c.role === 'dev' && c.author === dev))).toBe(true);
  });
  it('merged with open finding only counts open threads', () => {
    const out = applyFilters(rows, { mergedWithOpenFinding: true });
    expect(out.every((r) => r.pr?.state === 'merged' && !r.thread.resolved)).toBe(true);
  });
  it('free text requires all words and is case-insensitive', () => {
    expect(applyFilters(rows, { text: 'SQL injection' }).length).toBeGreaterThan(0);
    expect(applyFilters(rows, { text: 'sql zzzznonexistent' })).toHaveLength(0);
  });
  it('search runs over the masked text', () => {
    const row = {
      ...rows[0],
      comments: [{ ...rows[0].comments[0], body: 'key AKIAABCDEFGHIJKLMNOP here' }],
    };
    expect(searchText(row, 'AKIAABCDEFGHIJKLMNOP')).toBe(false);
    expect(searchText(row, 'redacted')).toBe(true);
  });
  it('combines filters', () => {
    const out = applyFilters(rows, { severity: 'high', resolved: false });
    expect(out.every((r) => r.thread.severity === 'high' && !r.thread.resolved)).toBe(true);
  });
});
describe('filter serialization', () => {
  it('round trip', () => {
    const f = { repo: 'a/b', severity: 'high' as const, resolved: false, hasDevReply: true, pr: 7, text: 'x y', prState: 'merged' as const, tool: 'wiz' };
    expect(filtersToSearch(f)).toContain('tool=wiz');
    expect(filtersFromSearch(filtersToSearch(f))).toEqual(f);
  });
  it('ignores invalid values', () => {
    expect(filtersFromSearch('severity=zzz&prState=zzz&pr=abc&resolved=2')).toEqual({});
  });
});

describe('classification filter', () => {
  const cls = (label: 'fixed' | 'question') => ({ label, confidence: 0.8, source: 'ai' as const, modelId: 'm', classifiedAt: null, correctedBy: null, correctedAt: null });
  const labelled = [{ ...rows[0], classification: cls('fixed') }, { ...rows[1], classification: cls('question') }, rows[2]];
  it('matches only rows with that label', () => {
    expect(applyFilters(labelled, { classification: 'fixed' })).toEqual([labelled[0]]);
    expect(applyFilters(labelled, { classification: 'other' })).toHaveLength(0);
  });
  it('round-trips through the search string and ignores unknown labels', () => {
    expect(filtersFromSearch(filtersToSearch({ classification: 'risk_accepted', tool: 'snyk' }))).toEqual({ classification: 'risk_accepted', tool: 'snyk' });
    expect(filtersFromSearch('classification=bogus')).toEqual({});
  });
});

describe('pull_request threads', () => {
  const mk = (resolved: boolean): ThreadRow => ({
    thread: { id: `c${resolved}`, repo: 'acme/a', prNumber: 1, kind: 'pull_request', tool: 'continuum', path: null, line: null, findingType: 'sast', severity: 'high', resolved, resolvedBy: resolved ? 'ana' : null, resolvedByKind: resolved ? 'person' : null, outdated: false, firstDevReplyAt: null, resolvedAt: resolved ? '2026-01-02T00:00:00Z' : null, createdAt: '2026-01-01T00:00:00Z' },
    pr: null,
    comments: [],
  });
  it('resolved filter matches a merged Continuum thread and its open counterpart', () => {
    const list = [mk(true), mk(false)];
    expect(applyFilters(list, { resolved: true }).map((r) => r.thread.id)).toEqual(['ctrue']);
    expect(applyFilters(list, { resolved: false }).map((r) => r.thread.id)).toEqual(['cfalse']);
  });
});
