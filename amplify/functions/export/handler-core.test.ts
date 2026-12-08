import { describe, expect, it, vi } from 'vitest';
import type { ThreadRow } from '@aikido-insights/domain';
import { ExportError, runExport, URL_EXPIRES_IN_SECONDS, type ExportDeps } from './handler-core';

const row = (id: string, severity: 'high' | 'low', body: string): ThreadRow => ({
  thread: {
    id, repo: 'org/a', prNumber: 1, kind: 'inline', path: 'a.ts', line: 1, findingType: 'sast', severity,
    resolved: false, resolvedBy: null, resolvedByKind: null, outdated: false, firstDevReplyAt: null,
    resolvedAt: null, createdAt: '2025-01-02T00:00:00.000Z',
  },
  pr: null,
  comments: [{ githubId: 1, author: 'x', role: 'dev', body, createdAt: '2025-01-02T00:00:00.000Z', deleted: false, url: 'u' }],
});

function makeDeps(rows: ThreadRow[] = [row('t1', 'high', 'AKIAABCDEFGHIJKLMNOP secret')]) {
  const deps = {
    listRows: vi.fn(async () => rows),
    putObject: vi.fn(async () => {}),
    presign: vi.fn(async (key: string) => `https://s3.example/${key}?sig=1`),
    writeAudit: vi.fn(async () => {}),
    now: () => new Date('2025-02-03T10:00:00.000Z'),
    randomId: () => 'uuid-1',
  } satisfies ExportDeps;
  return deps;
}
const event = (groups: string[] | null, filters = '{"severity":"high"}') => ({
  arguments: { filters },
  identity: { username: 'ana', groups },
});

describe('runExport (dependencias simuladas; no probado contra S3/AppSync reales)', () => {
  it('signs the URL with expiresIn 300', async () => {
    const deps = makeDeps();
    const res = await runExport(event(['viewer']), deps);
    expect(URL_EXPIRES_IN_SECONDS).toBe(300);
    expect(deps.presign).toHaveBeenCalledWith('exports/2025-02-03/uuid-1.csv', 300);
    expect(res).toMatchObject({ expiresInSeconds: 300, rows: 1 });
  });
  it('writes AuditLog with user, date and filters', async () => {
    const deps = makeDeps();
    await runExport(event(['admin']), deps);
    expect(deps.writeAudit).toHaveBeenCalledWith({
      user: 'ana',
      action: 'export',
      params: '{"severity":"high"}',
      createdAt: '2025-02-03T10:00:00.000Z',
    });
  });
  it('without an audit entry no URL is returned and no CSV is uploaded', async () => {
    const deps = makeDeps();
    deps.writeAudit.mockRejectedValueOnce(new Error('audit down'));
    await expect(runExport(event(['viewer']), deps)).rejects.toThrow('audit down');
    expect(deps.putObject).not.toHaveBeenCalled();
    expect(deps.presign).not.toHaveBeenCalled();
  });
  it('passes the filters to the load and drops unknown keys', async () => {
    const deps = makeDeps();
    await runExport(event(['viewer'], '{"severity":"high","evil":1}'), deps);
    expect(deps.listRows).toHaveBeenCalledWith({ severity: 'high' });
  });
  it('uploads a CSV with a BOM and masked credentials', async () => {
    const deps = makeDeps();
    await runExport(event(['viewer']), deps);
    const body = (deps.putObject.mock.calls[0] as unknown as [string, string])[1];
    expect(body.charCodeAt(0)).toBe(0xfeff);
    expect(body).not.toContain('AKIAABCDEFGHIJKLMNOP');
  });
  it('rejects users without the viewer/admin group and touches neither S3 nor audit', async () => {
    for (const groups of [null, [], ['other']]) {
      const deps = makeDeps();
      await expect(runExport(event(groups), deps)).rejects.toBeInstanceOf(ExportError);
      expect(deps.putObject).not.toHaveBeenCalled();
      expect(deps.writeAudit).not.toHaveBeenCalled();
    }
  });
  it('rejects filters that are not JSON', async () => {
    await expect(runExport(event(['viewer'], 'no-json'), makeDeps())).rejects.toBeInstanceOf(ExportError);
  });
  it('does not log comment text to the console', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m));
    await runExport(event(['viewer']), makeDeps([row('t1', 'high', 'UNIQUE-SECRET-TEXT')]));
    for (const s of spies) expect(JSON.stringify(s.mock.calls)).not.toContain('UNIQUE-SECRET-TEXT');
    spies.forEach((s) => s.mockRestore());
  });
});
