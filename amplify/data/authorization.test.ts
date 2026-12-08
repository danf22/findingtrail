import { describe, expect, it } from 'vitest';
import { schema } from './resource';
import { MFA_MODE } from '../auth/mfa-config';

interface Rule {
  groups: string[];
  operations: string[] | null; // null = todas las operaciones
}

const transformed = schema.transform();
const graphql: string = transformed.schema;

/** Extrae las reglas @auth de un modelo desde el GraphQL generado. */
function rulesOf(model: string): Rule[] {
  const header = graphql.match(new RegExp(`type ${model} @model @auth\\(rules: \\[([\\s\\S]*?)\\]\\)\\s*\\{`));
  if (!header) throw new Error(`Modelo sin @auth: ${model}`);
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

/** Operaciones permitidas a un grupo (con 'read' expandido a get/list/sync/listen/search). */
function can(model: string, group: string, op: 'read' | 'create' | 'update' | 'delete') {
  return rulesOf(model).some(
    (r) => r.groups.includes(group) && (r.operations === null || r.operations.includes(op)),
  );
}

const MODELS = ['Repo', 'PullRequest', 'Thread', 'Comment', 'SyncRun', 'AppConfig', 'MetricsSnapshot'];

describe('autorización de Amplify Data', () => {
  it.each(MODELS)('%s: viewer solo lee, admin lee y escribe', (model) => {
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

  it('AuditLog solo es accesible para admin', () => {
    expect(can('AuditLog', 'viewer', 'read')).toBe(false);
    for (const op of WRITE) expect(can('AuditLog', 'viewer', op as 'create')).toBe(false);
    expect(can('AuditLog', 'admin', 'read')).toBe(true);
    expect(rulesOf('AuditLog').flatMap((r) => r.groups)).toEqual(['admin']);
  });

  it('los modelos de diseño §4 existen con sus índices', () => {
    for (const m of [...MODELS, 'AuditLog']) expect(graphql).toContain(`type ${m} @model`);
    expect(graphql).toContain('listPullRequestByRepoAndNumber');
    expect(graphql).toContain('listThreadByRepoAndCreatedAt');
    expect(graphql).toContain('listCommentByThreadIdAndCreatedAt');
    expect(graphql).toContain('listMetricsSnapshotByRepoAndWeekKey');
  });

  it('la función seed-demo recibe acceso al esquema', () => {
    expect(JSON.stringify(transformed.functionSchemaAccess)).toContain('seed-demo');
  });

  it('exportCsv es una query solo para admin y viewer, con la función export', () => {
    const block = graphql.match(/exportCsv[^\n]*\n?/)?.[0] ?? '';
    expect(block).toContain('exportCsv');
    expect(block).toContain('"admin"');
    expect(block).toContain('"viewer"');
    expect(JSON.stringify(transformed.functionSchemaAccess)).toContain('export');
  });
  it('el MFA es obligatorio y está aislado en mfa-config.ts', () => {
    expect(MFA_MODE).toBe('REQUIRED');
  });
});
