import { describe, expect, it } from 'vitest';
import { DEFAULT_TOOLS, authorRules } from '@findingtrail/domain';
import type { Ctx } from '../context';
import { fakeDb } from '../testing/fakeDb';
import { applyResolution } from './resolution';

function setup(row: Record<string, unknown>) {
  const db = fakeDb({ threads: [row] });
  const ctx = { service: db.db, now: () => Date.parse('2026-02-01T00:00:00Z') } as unknown as Ctx;
  return { db, ctx };
}
const base = { id: 'acme/a#1:inline:1', resolved: false, resolved_state: 'open', resolved_by: null, resolved_by_kind: null, outdated: false, resolved_at: null };
const state = (by: string) => ({ resolved: true, outdated: false, resolvedBy: by });

describe('applyResolution resolver kind', () => {
  it('stores a person as person and a scanner bot as aikido', async () => {
    const a = setup({ ...base });
    await applyResolution(a.ctx, a.db.rows('threads')[0]!, state('dev-one'), DEFAULT_TOOLS);
    expect(a.db.rows('threads')[0]).toMatchObject({ resolved_by_kind: 'person' });
    const b = setup({ ...base });
    await applyResolution(b.ctx, b.db.rows('threads')[0]!, state('aikido-security[bot]'), DEFAULT_TOOLS);
    expect(b.db.rows('threads')[0]).toMatchObject({ resolved_by_kind: 'aikido' });
  });
  it('stores another bot as aikido (the generic bot value)', async () => {
    const s = setup({ ...base });
    await applyResolution(s.ctx, s.db.rows('threads')[0]!, state('some-tool[bot]'), DEFAULT_TOOLS);
    expect(s.db.rows('threads')[0]).toMatchObject({ resolved_by_kind: 'aikido' });
  });
  it('corrects a legacy dev row once and then is a no-op', async () => {
    const s = setup({ ...base, resolved: true, resolved_state: 'resolved', resolved_by: 'dev-one', resolved_by_kind: 'dev', resolved_at: '2026-01-05T00:00:00Z' });
    expect(await applyResolution(s.ctx, s.db.rows('threads')[0]!, state('dev-one'), DEFAULT_TOOLS)).toBe(true);
    expect(s.db.rows('threads')[0]).toMatchObject({ resolved_by_kind: 'person', resolved_at: '2026-01-05T00:00:00Z' });
    expect(await applyResolution(s.ctx, s.db.rows('threads')[0]!, state('dev-one'), DEFAULT_TOOLS)).toBe(false);
  });
});

describe('applyResolution with author rules', () => {
  it('stores a listed resolver as aikido and an unlisted one as person', async () => {
    const a = setup({ ...base });
    await applyResolution(a.ctx, a.db.rows('threads')[0]!, state('ci-helper'), DEFAULT_TOOLS, authorRules(['CI-Helper'], false));
    expect(a.db.rows('threads')[0]).toMatchObject({ resolved_by_kind: 'aikido' });
    const b = setup({ ...base });
    await applyResolution(b.ctx, b.db.rows('threads')[0]!, state('ci-helper'), DEFAULT_TOOLS, authorRules([], false));
    expect(b.db.rows('threads')[0]).toMatchObject({ resolved_by_kind: 'person' });
  });
  it('treats a GitLab reserved name as aikido only for GitLab rules', async () => {
    const a = setup({ ...base });
    await applyResolution(a.ctx, a.db.rows('threads')[0]!, state('project_42_bot_a1b2c3'), DEFAULT_TOOLS, authorRules([], true));
    expect(a.db.rows('threads')[0]).toMatchObject({ resolved_by_kind: 'aikido' });
    const b = setup({ ...base });
    await applyResolution(b.ctx, b.db.rows('threads')[0]!, state('project_42_bot_a1b2c3'), DEFAULT_TOOLS, authorRules([], false));
    expect(b.db.rows('threads')[0]).toMatchObject({ resolved_by_kind: 'person' });
  });
});
