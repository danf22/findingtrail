import { buildInlineThreads } from '../threads';
import { parseFinding } from '../parser';
import type { GithubComment, Severity } from '../types';

/** Datos 100 % sintéticos: sin repos, personas ni textos reales. */
export interface DemoRepo {
  fullName: string;
  archived: boolean;
  included: boolean;
  accessState: string;
  lastSyncOkAt: string;
  syncState: string;
  cursor: string | null;
}

export interface DemoPullRequest {
  repo: string;
  number: number;
  title: string;
  author: string;
  state: 'open' | 'merged' | 'closed';
  baseRef: string;
  createdAt: string;
  mergedAt: string | null;
  closedAt: string | null;
  url: string;
  mergedWithOpenFinding: boolean;
}

export interface DemoThread {
  id: string;
  repo: string;
  prNumber: number;
  kind: 'inline' | 'conversacion';
  path: string | null;
  line: number | null;
  findingType: string;
  severity: Severity;
  resolved: boolean;
  resolvedBy: string | null;
  resolvedByKind: 'aikido' | 'persona' | null;
  outdated: boolean;
  firstDevReplyAt: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface DemoComment {
  githubId: number;
  threadId: string;
  author: string;
  role: 'aikido' | 'dev' | 'otro_bot';
  body: string;
  createdAt: string;
  updatedAt: string;
  deleted: boolean;
  url: string;
}

export interface DemoAppConfig {
  demoMode: true;
  botPattern: string;
  repos: string[];
  historyStart: string;
  reconcileHours: number;
  retentionMonths: number;
}

export interface DemoDataset {
  repos: DemoRepo[];
  pullRequests: DemoPullRequest[];
  threads: DemoThread[];
  comments: DemoComment[];
  appConfig: DemoAppConfig;
}

export interface DemoOptions {
  seed?: number;
  /** Fecha de referencia ISO; fija para que el resultado sea determinista. */
  now?: string;
  prCount?: number;
}

export const DEMO_AIKIDO_LOGIN = 'aikido-security[bot]';
const DEV_LOGINS = ['ana-demo', 'luis-demo', 'marta-demo', 'sofia-demo', 'pablo-demo'];
const REPO_NAMES = [
  'demo-org/payments-api',
  'demo-org/web-portal',
  'demo-org/infra-terraform',
  'demo-org/mobile-app',
];
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const SEVERITY_WORD: Record<Exclude<Severity, 'desconocido'>, string> = {
  critica: 'Critical',
  alta: 'High',
  media: 'Medium',
  baja: 'Low',
};

/** Plantillas por tipo; cada una debe ser reconocida por DEFAULT_PARSER_RULES. */
const TYPE_TEMPLATES: Record<string, { text: string; path: string }[]> = {
  secretos: [
    { text: 'Hardcoded credential detected in configuration', path: 'src/config/settings.ts' },
    { text: 'Secret token committed in source file', path: 'src/client/api.ts' },
  ],
  sast: [
    { text: 'SQL injection risk in query construction', path: 'src/db/queries.ts' },
    { text: 'XSS: unsanitized input rendered in template', path: 'src/ui/render.tsx' },
  ],
  dependencias: [
    { text: 'Outdated dependency with CVE-2024-0001', path: 'package.json' },
    { text: 'Outdated dependency lodash, upgrade recommended', path: 'package-lock.json' },
  ],
  iac: [
    { text: 'Terraform resource allows public access', path: 'infra/main.tf' },
    { text: 'Dockerfile runs container as root', path: 'Dockerfile' },
  ],
  licencias: [{ text: 'License GPL-3.0 incompatible with project policy', path: 'package.json' }],
};
const TYPES = Object.keys(TYPE_TEMPLATES);
const SEVERITIES = ['critica', 'alta', 'media', 'baja'] as const;
const PR_TOPICS = [
  'Agregar validación de entrada',
  'Actualizar dependencias',
  'Refactor del módulo de pagos',
  'Corregir error de sesión',
  'Nueva pantalla de reportes',
  'Mejorar logs de auditoría',
  'Migrar configuración a variables',
  'Ajustes de rendimiento',
];

/** PRNG determinista (mulberry32). */
function createRng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)],
    chance: (p: number) => next() < p,
  };
}

export function generateDemoDataset(options: DemoOptions = {}): DemoDataset {
  const { seed = 20250115, now = '2025-01-06T12:00:00.000Z', prCount = 40 } = options;
  const rng = createRng(seed);
  const nowMs = Date.parse(now);
  const iso = (ms: number) => new Date(ms).toISOString();

  const repos: DemoRepo[] = REPO_NAMES.map((fullName) => ({
    fullName,
    archived: false,
    included: true,
    accessState: 'ok',
    lastSyncOkAt: iso(nowMs - HOUR),
    syncState: 'ok',
    cursor: null,
  }));

  const rawComments: GithubComment[] = [];
  const meta = new Map<string, { resolved: boolean; kind: 'aikido' | 'persona'; by: string; at: string; outdated: boolean }>();
  const prs: DemoPullRequest[] = [];
  let commentId = 1000;
  const prNumbers = new Map<string, number>();

  for (let i = 0; i < prCount; i++) {
    const repo = repos[i % repos.length].fullName;
    const number = (prNumbers.get(repo) ?? 100) + rng.int(1, 5);
    prNumbers.set(repo, number);
    const createdMs = nowMs - rng.int(3, 90) * DAY - rng.int(0, 23) * HOUR;
    const roll = rng.next();
    const state: DemoPullRequest['state'] = roll < 0.6 ? 'merged' : roll < 0.8 ? 'open' : 'closed';
    const endMs = Math.min(createdMs + rng.int(1, 10) * DAY, nowMs);
    const author = rng.pick(DEV_LOGINS);
    const url = `https://github.example/${repo}/pull/${number}`;

    const threadCount = rng.int(2, 8);
    for (let t = 0; t < threadCount; t++) {
      const type = rng.pick(TYPES);
      const severity = rng.pick(SEVERITIES);
      const tpl = rng.pick(TYPE_TEMPLATES[type]);
      const line = rng.int(1, 300);
      const rootId = ++commentId;
      const rootMs = createdMs + rng.int(1, 6) * HOUR;
      rawComments.push({
        id: rootId,
        kind: 'inline',
        repo,
        prNumber: number,
        author: DEMO_AIKIDO_LOGIN,
        authorType: 'Bot',
        body: `**${SEVERITY_WORD[severity]}** | ${tpl.text}`,
        createdAt: iso(rootMs),
        updatedAt: iso(rootMs),
        inReplyToId: null,
        path: tpl.path,
        line,
        url: `${url}#discussion_r${rootId}`,
      });
      const replies = rng.chance(0.65) ? rng.int(1, 3) : 0;
      let lastMs = rootMs;
      for (let r = 0; r < replies; r++) {
        lastMs += rng.int(1, 30) * HOUR;
        const id = ++commentId;
        rawComments.push({
          id,
          kind: 'inline',
          repo,
          prNumber: number,
          author: r % 2 === 0 ? author : rng.pick(DEV_LOGINS),
          authorType: 'User',
          body: rng.pick(['Revisado, lo corrijo.', 'Falso positivo en este caso.', 'Lo vemos en otro PR.']),
          createdAt: iso(lastMs),
          updatedAt: iso(lastMs),
          inReplyToId: rootId,
          path: tpl.path,
          line,
          url: `${url}#discussion_r${id}`,
        });
      }
      const resolved = rng.chance(state === 'open' ? 0.4 : 0.6);
      const byAikido = rng.chance(0.4);
      meta.set(`${repo}#${number}:inline:${rootId}`, {
        resolved,
        kind: byAikido ? 'aikido' : 'persona',
        by: byAikido ? DEMO_AIKIDO_LOGIN : author,
        at: iso(Math.min(lastMs + rng.int(1, 48) * HOUR, nowMs)),
        outdated: rng.chance(0.1),
      });
    }
    prs.push({
      repo,
      number,
      title: `${rng.pick(PR_TOPICS)} #${number}`,
      author,
      state,
      baseRef: 'main',
      createdAt: iso(createdMs),
      mergedAt: state === 'merged' ? iso(endMs) : null,
      closedAt: state === 'open' ? null : iso(endMs),
      url,
      mergedWithOpenFinding: false,
    });
  }

  // El dominio arma los hilos y el parser clasifica; el generador solo añade la resolución.
  const built = buildInlineThreads(rawComments, 'aikido');
  const threads: DemoThread[] = [];
  const comments: DemoComment[] = [];
  for (const th of built) {
    const m = meta.get(th.id)!;
    const finding = parseFinding(th.comments[0].body);
    threads.push({
      id: th.id,
      repo: th.repo,
      prNumber: th.prNumber,
      kind: 'inline',
      path: th.path,
      line: th.line,
      findingType: finding.type,
      severity: finding.severity,
      resolved: m.resolved,
      resolvedBy: m.resolved ? m.by : null,
      resolvedByKind: m.resolved ? m.kind : null,
      outdated: m.outdated,
      firstDevReplyAt: th.firstDevReplyAt,
      resolvedAt: m.resolved ? m.at : null,
      createdAt: th.comments[0].createdAt,
    });
    for (const c of th.comments) {
      comments.push({
        githubId: c.id,
        threadId: th.id,
        author: c.author,
        role: c.role,
        body: c.body,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt ?? c.createdAt,
        deleted: false,
        url: c.url ?? '',
      });
    }
  }

  for (const pr of prs) {
    pr.mergedWithOpenFinding =
      pr.mergedAt !== null &&
      threads.some((t) => t.repo === pr.repo && t.prNumber === pr.number && !t.resolved);
  }

  return {
    repos,
    pullRequests: prs,
    threads,
    comments,
    appConfig: {
      demoMode: true,
      botPattern: 'aikido',
      repos: REPO_NAMES,
      historyStart: iso(nowMs - 90 * DAY),
      reconcileHours: 24,
      retentionMonths: 24,
    },
  };
}
