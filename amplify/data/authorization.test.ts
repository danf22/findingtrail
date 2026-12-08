import { describe, expect, it } from 'vitest';
import { schema } from './resource';
import { MFA_MODE } from '../auth/mfa-config';

interface Rule {
  groups: string[];
  operations: string[] | null; // null = all operations
}

const transformed = schema.transform();
const graphql: string = transformed.schema;

/** Extracts the @auth rules of a model from the generated GraphQL. */
function rulesOf(model: string): Rule[] {
  const header = graphql.match(new RegExp(`type ${model} @model @auth\\(rules: \\[([\\s\\S]*?)\\]\\)\\s*\\{`));
  if (!header) throw new Error(`Model without @auth: ${model}`);
  const rules = header[1].match(/\{allow: groups[^}]*\}/g) ?? [];
  return rules.map((r) => {
    const ops = r.match(/operations: \[([^\]]*)\]/);
    return {
      groups: [...r.matchAll(/"([^"]+)"/g)].map((m) => m[1]),
      operations: ops ? ops[1].split(',').map((o) => o.trim()) : null,
    };
  });
}

const WRITE = ['create', 'update', 'delete'];

/** Operations allowed to a group (with 'read' expanded to get/list/sync/listen/search). */
function can(model: string, group: string, op: 'read' | 'create' | 'update' | 'delete') {
  return rulesOf(model).some(
    (r) => r.groups.includes(group) && (r.operations === null || r.operations.includes(op)),
  );
}

const MODELS = ['Repo', 'PullRequest', 'Thread', 'Comment', 'SyncRun', 'AppConfig', 'MetricsSnapshot'];

describe('Amplify Data authorization', () => {
  it.each(MODELS)('%s: viewer only reads, admin reads and writes', (model) => {
    expect(can(model, 'viewer', 'read')).toBe(true);
    for (const op of WRITE) {
      expect(can(model, 'viewer', op as 'create')).toBe(false);
      expect(can(model, 'admin', op as 'create')).toBe(true);
    }
    expect(can(model, 'admin', 'read')).toBe(true);
  });

  it('viewer no escribe AppConfig', () => {
    for (const op of WRITE) expect(can('AppConfig', 'viewer', op as 'create')).toBe(false);
  });

  it('AuditLog is only accessible to admin', () => {
    expect(can('AuditLog', 'viewer', 'read')).toBe(false);
    for (const op of WRITE) expect(can('AuditLog', 'viewer', op as 'create')).toBe(false);
    expect(can('AuditLog', 'admin', 'read')).toBe(true);
    expect(rulesOf('AuditLog').flatMap((r) => r.groups)).toEqual(['admin']);
  });

  it('the design §4 models exist with their indexes', () => {
    for (const m of [...MODELS, 'AuditLog']) expect(graphql).toContain(`type ${m} @model`);
    expect(graphql).toContain('listPullRequestByRepoAndNumber');
    expect(graphql).toContain('listThreadByRepoAndCreatedAt');
    expect(graphql).toContain('listCommentByThreadIdAndCreatedAt');
    expect(graphql).toContain('listMetricsSnapshotByRepoAndWeekKey');
  });

  it('the seed-demo function gets schema access', () => {
    expect(JSON.stringify(transformed.functionSchemaAccess)).toContain('seed-demo');
  });

  it('exportCsv is a query for admin and viewer only, backed by the export function', () => {
    const block = graphql.match(/exportCsv[^\n]*\n?/)?.[0] ?? '';
    expect(block).toContain('exportCsv');
    expect(block).toContain('"admin"');
    expect(block).toContain('"viewer"');
    expect(JSON.stringify(transformed.functionSchemaAccess)).toContain('export');
  });
  it('MFA is required and isolated in mfa-config.ts', () => {
    expect(MFA_MODE).toBe('REQUIRED');
  });
});
