import { describe, expect, it } from 'vitest';
import { generateDemoDataset } from '@aikido-insights/domain';
import { buildSeedSql, sql } from './gen-seed';
const ds = generateDemoDataset();
describe('sql()', () => {
  it('escapes single quotes and keeps other characters', () => {
    expect(sql("it's")).toBe("'it''s'");
    expect(sql("a''b; drop table x; --")).toBe("'a''''b; drop table x; --'");
    expect(sql('back\\slash\nnewline')).toBe("'back\\slash\nnewline'");
  });
  it('renders null, numbers, booleans and jsonb', () => {
    expect(sql(null)).toBe('null');
    expect(sql(undefined)).toBe('null');
    expect(sql(42)).toBe('42');
    expect(sql(false)).toBe('false');
    expect(sql(['a', "b'c"])).toBe(`'["a","b''c"]'::jsonb`);
  });
  it('rejects NUL bytes and non-finite numbers', () => {
    expect(() => sql('a\0b')).toThrow();
    expect(() => sql(NaN)).toThrow();
  });
});
describe('buildSeedSql()', () => {
  const out = buildSeedSql(ds);
  const count = (table: string) => {
    const m = out.match(new RegExp(`insert into public\\.${table} \\([^)]*\\) values\\n([\\s\\S]*?)\\non conflict`));
    return m ? m[1].split('\n').length : 0;
  };
  it('is idempotent: every insert has an upsert clause', () => {
    const inserts = out.match(/^insert into /gm) ?? [];
    expect(inserts).toHaveLength(5);
    expect(out.match(/^on conflict \(.*\) do update set /gm)).toHaveLength(5);
  });
  it('has one value row per dataset row', () => {
    expect(count('repos')).toBe(ds.repos.length);
    expect(count('pull_requests')).toBe(ds.pullRequests.length);
    expect(count('threads')).toBe(ds.threads.length);
    // Comment bodies can span lines, so rows are counted by their leading github_id.
    const comments = out.match(/insert into public\.comments \([^)]*\) values\n([\s\S]*?)\non conflict/)![1]!;
    expect(comments.match(/^  \(\d+, /gm)).toHaveLength(ds.comments.length);
    expect(count('app_config')).toBe(1);
  });
  it("marks every repo row with source 'demo'", () => {
    const m = out.match(/insert into public\.repos \(([^)]*)\) values\n([\s\S]*?)\non conflict/)!;
    expect(m[1]).toContain('source');
    for (const row of m[2].split('\n')) expect(row).toMatch(/, 'demo'\)[,;]?$/);
  });
  it('seeds demo_mode true and the singleton id', () => {
    expect(out).toMatch(/\('singleton', .*, true\)/);
  });
  it('is deterministic', () => {
    expect(buildSeedSql(generateDemoDataset())).toBe(out);
  });
});
