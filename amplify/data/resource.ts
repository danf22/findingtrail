import { a, defineData, type ClientSchema } from '@aws-amplify/backend';
import { seedDemo } from '../functions/seed-demo/resource';
import { exportFn } from '../functions/export/resource';

// Lectura: admin y viewer. Escritura: solo admin. El rol de la función seed-demo se agrega a nivel de esquema.
const readAll = (allow: Parameters<Parameters<ReturnType<typeof a.model>['authorization']>[0]>[0]) => [
  allow.groups(['admin', 'viewer']).to(['read']),
  allow.group('admin'),
];

export const schema = a
  .schema({
    Repo: a
      .model({
        fullName: a.string().required(),
        archived: a.boolean().default(false),
        included: a.boolean().default(true),
        accessState: a.string(),
        lastSyncOkAt: a.datetime(),
        syncState: a.string(),
        cursor: a.string(),
      })
      .secondaryIndexes((index) => [index('fullName')])
      .authorization(readAll),

    PullRequest: a
      .model({
        repo: a.string().required(),
        number: a.integer().required(),
        title: a.string(),
        author: a.string(),
        state: a.string(),
        baseRef: a.string(),
        createdAt: a.datetime(),
        mergedAt: a.datetime(),
        closedAt: a.datetime(),
        url: a.string(),
        mergedWithOpenFinding: a.boolean().default(false),
      })
      .secondaryIndexes((index) => [index('repo').sortKeys(['number'])])
      .authorization(readAll),

    Thread: a
      .model({
        repo: a.string().required(),
        prNumber: a.integer().required(),
        kind: a.string().required(),
        path: a.string(),
        line: a.integer(),
        findingType: a.string(),
        severity: a.string(),
        resolved: a.boolean().default(false),
        // 'abierto' | 'resuelto': DynamoDB no admite booleanos como clave, por eso el índice usa este campo.
        resolvedState: a.string(),
        resolvedBy: a.string(),
        resolvedByKind: a.string(),
        outdated: a.boolean().default(false),
        firstDevReplyAt: a.datetime(),
        resolvedAt: a.datetime(),
        createdAt: a.datetime(),
        classification: a.string(),
      })
      .secondaryIndexes((index) => [
        index('repo').sortKeys(['createdAt']).name('byRepoCreatedAt'),
        index('resolvedState').sortKeys(['severity']).name('byResolvedSeverity'),
        index('prNumber').name('byPrNumber'),
      ])
      .authorization(readAll),

    Comment: a
      .model({
        githubId: a.string().required(),
        threadId: a.string().required(),
        author: a.string(),
        role: a.string(),
        body: a.string(),
        createdAt: a.datetime(),
        updatedAt: a.datetime(),
        deleted: a.boolean().default(false),
        url: a.string(),
      })
      .secondaryIndexes((index) => [index('threadId').sortKeys(['createdAt'])])
      .authorization(readAll),

    SyncRun: a
      .model({
        type: a.string(),
        repo: a.string().required(),
        startedAt: a.datetime().required(),
        finishedAt: a.datetime(),
        result: a.string(),
        errors: a.json(),
        correlationId: a.string(),
      })
      .secondaryIndexes((index) => [index('repo').sortKeys(['startedAt'])])
      .authorization(readAll),

    // Solo admin lee y escribe.
    AuditLog: a
      .model({
        user: a.string().required(),
        action: a.string().required(),
        params: a.json(),
        createdAt: a.datetime().required(),
      })
      .secondaryIndexes((index) => [index('user').sortKeys(['createdAt'])])
      .authorization((allow) => [allow.group('admin')]),

    // Singleton: id fijo 'singleton'.
    AppConfig: a
      .model({
        botPattern: a.string(),
        repos: a.json(),
        historyStart: a.datetime(),
        reconcileHours: a.integer(),
        parserRules: a.json(),
        retentionMonths: a.integer(),
        demoMode: a.boolean().default(false),
      })
      .authorization(readAll),

    MetricsSnapshot: a
      .model({
        repo: a.string().required(),
        weekKey: a.string().required(),
        countsByType: a.json(),
        countsBySeverity: a.json(),
        threadsWithReply: a.integer(),
        threadsResolved: a.integer(),
        replyDurations: a.json(),
        resolutionDurations: a.json(),
      })
      .secondaryIndexes((index) => [index('repo').sortKeys(['weekKey'])])
      .authorization(readAll),
    // Devuelve JSON {url, expiresInSeconds, rows}; la URL prefirmada vence en 5 minutos.
    exportCsv: a
      .query()
      .arguments({ filters: a.string() })
      .returns(a.string())
      .authorization((allow) => [allow.groups(['admin', 'viewer'])])
      .handler(a.handler.function(exportFn)),
  })
  .authorization((allow) => [allow.resource(seedDemo), allow.resource(exportFn)]);

export type Schema = ClientSchema<typeof schema>;

export const data = defineData({
  schema,
  authorizationModes: { defaultAuthorizationMode: 'userPool' },
});
