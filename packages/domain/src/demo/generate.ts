import { buildConversationThreads, buildInlineThreads, buildPullRequestThreads, type PullRequestInput } from '../threads';
import { DEPENDENCY_UPDATE_TYPE, parseFinding, withPrTitleSeverity } from '../parser';
import { parseToolComment } from '../tool-parsers';
import { DEFAULT_TOOLS, type ToolConfig } from '../tools';
import type { GithubComment, ParsedFinding, Severity } from '../types';

/** 100% synthetic data: no real repos, people or text. */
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
  kind: 'inline' | 'conversation' | 'pull_request';
  /** Scanner tool id: 'aikido' for the original demo threads. */
  tool: string;
  path: string | null;
  line: number | null;
  findingType: string;
  severity: Severity;
  resolved: boolean;
  resolvedBy: string | null;
  resolvedByKind: 'aikido' | 'person' | null;
  outdated: boolean;
  firstDevReplyAt: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface DemoComment {
  githubId: number;
  threadId: string;
  author: string;
  role: 'aikido' | 'dev' | 'other_bot';
  body: string;
  createdAt: string;
  updatedAt: string;
  deleted: boolean;
  url: string;
}

export interface DemoAppConfig {
  demoMode: true;
  botPattern: string;
  tools: ToolConfig[];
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
  /** Reference ISO date; fixed so the result is deterministic. */
  now?: string;
  prCount?: number;
}

export const DEMO_AIKIDO_LOGIN = 'aikido-security[bot]';
export const DEMO_SNYK_LOGIN = 'snyk-io[bot]';
export const DEMO_WIZ_LOGIN = 'wiz-demo-tenant-app[bot]';
export const DEMO_SONAR_LOGIN = 'sonarqubecloud[bot]';
export const DEMO_DEPENDABOT_LOGIN = 'dependabot[bot]';
export const DEMO_CONTINUUM_LOGIN = 'aws-continuum[bot]';
/** What the advisory lookup gives a demo Dependabot PR, by PR number (no PRNG draw, so the rest of the data is unchanged). */
const DEMO_DEPENDABOT_FINDINGS: ParsedFinding[] = [
  { type: 'dependencies', severity: 'high' },
  { type: 'dependencies', severity: 'medium' },
  { type: DEPENDENCY_UPDATE_TYPE, severity: 'info' },
  { type: 'dependencies', severity: 'critical' },
  { type: 'dependencies', severity: 'low' },
];
const demoDependabotFinding = (pr: number): ParsedFinding => DEMO_DEPENDABOT_FINDINGS[pr % DEMO_DEPENDABOT_FINDINGS.length]!;
/** Default tools with every tool enabled, so the demo also shows Dependabot, which is off by default. */
export const DEMO_TOOLS: ToolConfig[] = DEFAULT_TOOLS.map((t) => ({ ...t, enabled: true }));
const DEV_LOGINS = ['ana-demo', 'luis-demo', 'marta-demo', 'sofia-demo', 'pablo-demo'];
const REPO_NAMES = [
  'demo-org/payments-api',
  'demo-org/web-portal',
  'demo-org/infra-terraform',
  'demo-org/mobile-app',
];
/** Synthetic GitLab projects: `host/group/project` is how the app tells GitLab from GitHub (see `repoHost`). */
export const DEMO_GITLAB_REPOS = ['gitlab.com/demo-group/payments-service', 'gitlab.com/demo-group/web-frontend'];
/** Plausible bot logins for GitLab project access tokens; they match the default tool patterns. */
const DEMO_GITLAB_AIKIDO_LOGIN = 'aikido-security-bot';
const DEMO_GITLAB_SNYK_LOGIN = 'snyk-bot';
const DEMO_GITLAB_SONAR_LOGIN = 'sonarcloud';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const SEVERITY_WORD: Record<Exclude<Severity, 'unknown' | 'info'>, string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

/** Templates per type; each one must be recognized by DEFAULT_PARSER_RULES. */
const TYPE_TEMPLATES: Record<string, { text: string; path: string }[]> = {
  secrets: [
    { text: 'Hardcoded credential detected in configuration', path: 'src/config/settings.ts' },
    { text: 'Secret token committed in source file', path: 'src/client/api.ts' },
  ],
  sast: [
    { text: 'SQL injection risk in query construction', path: 'src/db/queries.ts' },
    { text: 'XSS: unsanitized input rendered in template', path: 'src/ui/render.tsx' },
  ],
  dependencies: [
    { text: 'Outdated dependency with CVE-2024-0001', path: 'package.json' },
    { text: 'Outdated dependency lodash, upgrade recommended', path: 'package-lock.json' },
  ],
  iac: [
    { text: 'Terraform resource allows public access', path: 'infra/main.tf' },
    { text: 'Dockerfile runs container as root', path: 'Dockerfile' },
  ],
  licenses: [{ text: 'License GPL-3.0 incompatible with project policy', path: 'package.json' }],
};
const TYPES = Object.keys(TYPE_TEMPLATES);
const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
const PR_TOPICS = [
  'Add input validation',
  'Update dependencies',
  'Refactor payments module',
  'Fix session bug',
  'New reports screen',
  'Improve audit logs',
  'Move configuration to variables',
  'Performance tweaks',
];

/** Deterministic PRNG (mulberry32). */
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
  const meta = new Map<string, { resolved: boolean; kind: 'aikido' | 'person'; by: string; at: string; outdated: boolean }>();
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
          body: rng.pick(['Reviewed, I will fix it.', 'False positive in this case.', 'We will handle it in another PR.']),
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
        kind: byAikido ? 'aikido' : 'person',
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

  // The domain builds the threads and the parser classifies them; the generator only adds the resolution.
  const built = buildInlineThreads(rawComments, 'aikido');
  const threads: DemoThread[] = [];
  const comments: DemoComment[] = [];
  for (const th of built) {
    const m = meta.get(th.id)!;
    const prTitle = prs.find((p) => p.repo === th.repo && p.number === th.prNumber)?.title;
    const finding = withPrTitleSeverity(parseFinding(th.comments[0].body), prTitle);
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
      tool: 'aikido',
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

  appendOtherToolThreads(seed + 1, nowMs, prs, threads, comments);
  appendContinuumPullRequests(seed + 2, nowMs, prs, threads, comments);
  // Last on purpose: the earlier generators pick PRs and repos from `prs`, so GitLab data must not exist yet.
  repos.push(...appendGitlabMergeRequests(seed + 3, nowMs, prs, threads, comments));
  for (const pr of prs) {
    pr.mergedWithOpenFinding =
      pr.mergedAt !== null &&
      threads.some((t) => t.repo === pr.repo && t.prNumber === pr.number && t.kind === 'inline' && !t.resolved);
  }

  return {
    repos,
    pullRequests: prs,
    threads,
    comments,
    appConfig: {
      demoMode: true,
      botPattern: 'aikido',
      tools: DEMO_TOOLS,
      repos: [...REPO_NAMES, ...DEMO_GITLAB_REPOS],
      historyStart: iso(nowMs - 90 * DAY),
      reconcileHours: 24,
      retentionMonths: 24,
    },
  };
}

const WIZ_BADGE = (severity: string) =>
  `<a><picture><source media="(prefers-color-scheme: dark)" srcset="https://assets.wiz.io/wiz-code/long_severity_tags/${severity.toLowerCase()}_dark.svg"><source media="(prefers-color-scheme: light)" srcset="https://assets.wiz.io/wiz-code/long_severity_tags/${severity.toLowerCase()}_light.svg"><img align="top" valign="top" alt="${severity}" title="${severity}" src="https://assets.wiz.io/wiz-code/long_severity_tags/${severity.toLowerCase()}_light.svg"></picture></a>`;

/** Wiz inline comments in the observed structure: severity badge, finding type, body and hidden WizRule marker. */
const WIZ_INLINE: { path: string; body: (sev: string, id: number) => string }[] = [
  {
    path: 'package.json',
    body: (sev, id) =>
      `${WIZ_BADGE(sev)}&ensp;Vulnerability Finding \n\nThe following vulnerability impacts **\`demo-lib\`** versions **\\<\`2.4.1\`**: **\`CVE-2024-${id}\`**.\n\nThese can be remediated by updating to version **\`2.4.1\`** or higher.\n\n<!-- WizScan-demo-${id}-Remediation -->\n\n<!-- WizRule-Vulnerability-CVE-2024-${id} -->`,
  },
  {
    path: 'infra/main.tf',
    body: (sev, id) =>
      `${WIZ_BADGE(sev)}&ensp;IaC Finding\n\nMatched configuration rule "**Storage bucket should block public access**"  [**DEMO-${id}**].\n\n> Rule ID: demo-${id}\n\n<!-- WizScan-demo-${id}-Annotation -->\n\n<!-- WizRule-IaC-demo-${id} -->`,
  },
  {
    path: 'package.json',
    body: (sev, id) =>
      `${WIZ_BADGE(sev)}&ensp;Software Management Finding - Software License\n\n**Code library with Restrictive license**\n\nCode library \`demo-lib\` has \`GPL-2.0-only\` license, categorized as \`Restrictive\`.\n\n<!-- WizScan-demo-${id}-Annotation -->\n\n<!-- WizRule-SoftwareManagement-demo-${id} -->`,
  },
  {
    path: 'requirements.txt',
    body: (sev, id) =>
      `${WIZ_BADGE(sev)}&ensp;Software Management Finding - Patch Management\n\n**Component is out of date**\n\n<!-- WizScan-demo-${id}-Annotation -->\n\n<!-- WizRule-SoftwareManagement-demo-${id} -->`,
  },
];

const SNYK_ENGINES = ['Open Source Security', 'Licenses', 'Code Security', 'Secrets'] as const;

/** Snyk "checks have failed" or "checks have passed" comment in the observed table format. */
function snykBody(passed: boolean, engine: number, severity: number, count: number): string {
  const rows = SNYK_ENGINES.map((name, i) => {
    const counts = [0, 0, 0, 0];
    const failed = !passed && i === engine;
    if (failed) counts[severity] = count;
    const status = failed ? ':no_entry:' : ':white_check_mark:';
    return `| ${status} | ${name}| ${counts.join(' | ')} | [ ${failed ? count : 0} issues](https://app.snyk.io/org/demo/pr-checks/demo) |`;
  });
  const total = passed ? 0 : count;
  const head = passed
    ? '### :white_check_mark: **Snyk checks have passed. No issues have been found so far.**'
    : `### :no_entry: **Snyk checks have failed. ${total} issues have been found so far.**`;
  return `${head}\n\n| Status | Scan Engine | Critical | High | Medium | Low | Total (${total}) |\n|---|---|---|---|---|---|---|\n${rows.join('\n')}`;
}

/** SonarQube Cloud quality gate comment in the observed format. */
function sonarBody(passed: boolean, conditions: string[]): string {
  const link = 'https://sonarcloud.io/dashboard?id=demo-org_demo&pullRequest=1';
  if (passed) {
    return `## [![Quality Gate Passed]()](${link}) **Quality Gate passed**  \nIssues  \n[0 New issues](${link})  \n[0 Accepted issues](${link})\n\nMeasures  \n[0 Security Hotspots](${link})  \n[100.0% Coverage on New Code](${link})  \n[0.0% Duplication on New Code](${link})  \n  \n[See analysis details on SonarQube Cloud](${link})\n\n`;
  }
  const lines = conditions.map((c) => `[${c}](${link}) (required ≤ 0)`).join('  \n');
  return `## [![Quality Gate Failed]()](${link}) **Quality Gate failed**  \nFailed conditions  \n${lines}  \n  \n[See analysis details on SonarQube Cloud](${link})\n\n`;
}

const SONAR_FAILURES = [
  ['1 New Critical Issues', '2 New Minor Issues'],
  ['3 New Major Issues'],
  ['1 Security Hotspot', '1 New Critical Issues'],
  ['2 New Minor Issues'],
];

/**
 * Adds synthetic Wiz, Snyk, SonarQube Cloud and Dependabot threads on existing PRs. It uses its own PRNG
 * (`seed + 1`) and runs after the Aikido generation, so the Aikido threads, ids and counts do not change.
 * The threads go through the domain builders and `parseToolComment`, so the parsers are exercised.
 */
function appendOtherToolThreads(
  seed: number,
  nowMs: number,
  prs: DemoPullRequest[],
  threads: DemoThread[],
  comments: DemoComment[],
): void {
  const rng = createRng(seed);
  const iso = (ms: number) => new Date(ms).toISOString();
  let id = 50_000;
  const raw: GithubComment[] = [];
  const meta = new Map<string, { resolved: boolean; at: string; outdated: boolean }>();
  const used = new Set<string>();
  const pickPr = (tool: string) => {
    for (let i = 0; i < 20; i++) {
      const pr = rng.pick(prs);
      if (!used.has(`${pr.repo}#${pr.number}:${tool}`)) {
        used.add(`${pr.repo}#${pr.number}:${tool}`);
        return pr;
      }
    }
    return null;
  };
  const at = (pr: DemoPullRequest) => Math.min(Date.parse(pr.createdAt) + rng.int(1, 6) * HOUR, nowMs);
  const devLogin = (pr: DemoPullRequest) => (rng.chance(0.5) ? pr.author : rng.pick(DEV_LOGINS));

  // Wiz: inline threads. Several per PR are allowed, so the (PR, tool) guard is not used.
  for (let i = 0; i < 70; i++) {
    const pr = rng.pick(prs);
    const tpl = rng.pick(WIZ_INLINE);
    const severity = rng.pick(['Critical', 'High', 'Medium', 'Low']);
    const rootId = ++id;
    const rootMs = at(pr);
    const line = rng.int(1, 120);
    raw.push({
      id: rootId,
      kind: 'inline',
      repo: pr.repo,
      prNumber: pr.number,
      author: DEMO_WIZ_LOGIN,
      authorType: 'Bot',
      body: tpl.body(severity, rootId),
      createdAt: iso(rootMs),
      updatedAt: iso(rootMs),
      inReplyToId: null,
      path: tpl.path,
      line,
      url: `${pr.url}#discussion_r${rootId}`,
    });
    let lastMs = rootMs;
    if (rng.chance(0.6)) {
      lastMs = Math.min(rootMs + rng.int(1, 30) * HOUR, nowMs);
      const replyId = ++id;
      raw.push({
        id: replyId,
        kind: 'inline',
        repo: pr.repo,
        prNumber: pr.number,
        author: devLogin(pr),
        authorType: 'User',
        body: rng.pick(['#wiz_ignore accepted risk', 'Reviewed, I will fix it.', 'We will handle it in another PR.']),
        createdAt: iso(lastMs),
        updatedAt: iso(lastMs),
        inReplyToId: rootId,
        path: tpl.path,
        line,
        url: `${pr.url}#discussion_r${replyId}`,
      });
    }
    meta.set(`${pr.repo}#${pr.number}:inline:${rootId}`, {
      resolved: rng.chance(pr.state === 'open' ? 0.4 : 0.6),
      at: iso(Math.min(lastMs + rng.int(1, 48) * HOUR, nowMs)),
      outdated: rng.chance(0.1),
    });
  }

  // Conversation threads: one bot comment per (PR, tool), sometimes followed by a dev reply.
  const conversation = (
    login: string,
    tool: string,
    count: number,
    body: (n: number) => string,
    replies: [string, string] = ['Looking into it.', 'Known issue, tracked separately.'],
  ) => {
    for (let i = 0; i < count; i++) {
      const pr = pickPr(tool);
      if (!pr) continue;
      const botId = ++id;
      const botMs = at(pr);
      raw.push({
        id: botId,
        kind: 'conversation',
        repo: pr.repo,
        prNumber: pr.number,
        author: login,
        authorType: 'Bot',
        body: body(i),
        createdAt: iso(botMs),
        updatedAt: iso(botMs),
        url: `${pr.url}#issuecomment-${botId}`,
      });
      if (rng.chance(0.4)) {
        const devId = ++id;
        const devMs = Math.min(botMs + rng.int(1, 30) * HOUR, nowMs);
        raw.push({
          id: devId,
          kind: 'conversation',
          repo: pr.repo,
          prNumber: pr.number,
          author: devLogin(pr),
          authorType: 'User',
          body: rng.pick(replies),
          createdAt: iso(devMs),
          updatedAt: iso(devMs),
          url: `${pr.url}#issuecomment-${devId}`,
        });
      }
    }
  };
  conversation(DEMO_SNYK_LOGIN, 'snyk', 54, (i) =>
    i % 3 === 2 ? snykBody(true, 0, 0, 0) : snykBody(false, rng.int(0, 3), rng.int(0, 3), rng.int(1, 9)),
  );
  conversation(DEMO_SONAR_LOGIN, 'sonarqube', 50, (i) =>
    i % 3 === 2 ? sonarBody(true, []) : sonarBody(false, rng.pick(SONAR_FAILURES)),
  );
  conversation(DEMO_DEPENDABOT_LOGIN, 'dependabot', 44, () => `Superseded by #${rng.int(10, 99)}.`, [
    'Dev-only dependency, not reachable in production. Closing.',
    'Will bump it with the next batch of updates.',
  ]);

  const tools = DEMO_TOOLS;
  const byId = new Map(tools.map((t) => [t.id, t]));
  const built = [...buildInlineThreads(raw, tools), ...buildConversationThreads(raw, tools)];
  for (const th of built) {
    const tool = byId.get(th.tool)!;
    // Dependabot comments carry no severity; the sync Lambda takes it from GitHub advisories, which the demo has not.
    const finding = th.tool === 'dependabot' ? demoDependabotFinding(th.prNumber) : parseToolComment(th.tool, th.comments[0].body, tool.rules, th.path);
    const m = meta.get(th.id);
    const resolved = th.kind === 'inline' && !!m?.resolved;
    threads.push({
      id: th.id,
      repo: th.repo,
      prNumber: th.prNumber,
      kind: th.kind,
      path: th.path,
      line: th.line,
      findingType: finding.type,
      severity: finding.severity,
      resolved,
      resolvedBy: resolved ? DEMO_WIZ_LOGIN : null,
      resolvedByKind: resolved ? 'aikido' : null,
      outdated: !!m?.outdated,
      firstDevReplyAt: th.firstDevReplyAt,
      resolvedAt: resolved ? m!.at : null,
      createdAt: th.comments[0].createdAt,
      tool: th.tool,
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
}

/** Invented fix descriptions in the shape of a Continuum PR: a risk assessment with the severity line. */
const CONTINUUM_FIXES: { title: string; path: string; text: string }[] = [
  { title: 'Check ownership before returning an order', path: 'src/orders/handler.ts', text: 'The order handler returns any order by id. The fix compares the order owner with the caller.' },
  { title: 'Require a role on the export endpoint', path: 'src/reports/export.ts', text: 'The export route skips the role check. The fix rejects callers without the reports role.' },
  { title: 'Scope the document query to the tenant', path: 'src/docs/queries.ts', text: 'The document query filters only by id. The fix adds the tenant to the filter.' },
  { title: 'Validate the redirect target after sign-in', path: 'src/auth/callback.ts', text: 'The callback follows any redirect parameter. The fix allows only relative paths.' },
];
/** Planned outcome per demo Continuum PR, in order: the 8 original outcomes, repeated five times (25 open, 10 merged, 5 closed without merge). */
const CONTINUUM_BASE_STATES: DemoPullRequest['state'][] = ['open', 'merged', 'open', 'open', 'closed', 'open', 'merged', 'open'];
const CONTINUUM_STATES: DemoPullRequest['state'][] = Array.from({ length: 5 }, () => CONTINUUM_BASE_STATES).flat();
/**
 * Adds 40 synthetic AWS Continuum fix PRs (numbers 900+) with their own PRNG (`seed + 2`), after every other tool,
 * so no earlier data changes. Each PR becomes one `pull_request` thread through `buildPullRequestThreads`
 * and `parseToolComment`. A merged PR is resolved by a developer at merge time.
 */
function appendContinuumPullRequests(
  seed: number,
  nowMs: number,
  prs: DemoPullRequest[],
  threads: DemoThread[],
  comments: DemoComment[],
): void {
  const rng = createRng(seed);
  const iso = (ms: number) => new Date(ms).toISOString();
  const repos = [...new Set(prs.map((p) => p.repo))];
  const tool = DEMO_TOOLS.find((t) => t.id === 'continuum')!;
  const pulls: PullRequestInput[] = [];
  const raw: GithubComment[] = [];
  const mergers = new Map<string, string>();
  let replyId = 90_000;
  CONTINUUM_STATES.forEach((state, i) => {
    const repo = repos[i % repos.length]!;
    const number = 900 + Math.floor(i / repos.length);
    const fix = CONTINUUM_FIXES[i % CONTINUUM_FIXES.length]!;
    const severity = rng.pick(['Critical', 'High', 'Medium', 'Low']);
    const createdMs = nowMs - rng.int(3, 40) * DAY - rng.int(0, 23) * HOUR;
    const endMs = Math.min(createdMs + rng.int(1, 5) * DAY, nowMs);
    const url = `https://github.example/${repo}/pull/${number}`;
    const dev = rng.pick(DEV_LOGINS);
    pulls.push({
      id: 70_000 + i,
      repo,
      number,
      title: `Continuum fix: ${fix.title}`,
      body: `## Risk assessment\n\n**Severity: ${severity}**\n\n${fix.text}\n\nChanged file: \`${fix.path}\``,
      author: DEMO_CONTINUUM_LOGIN,
      authorType: 'Bot',
      createdAt: iso(createdMs),
      url,
    });
    prs.push({
      repo,
      number,
      title: `Continuum fix: ${fix.title}`,
      author: DEMO_CONTINUUM_LOGIN,
      state,
      baseRef: 'main',
      createdAt: iso(createdMs),
      mergedAt: state === 'merged' ? iso(endMs) : null,
      closedAt: state === 'open' ? null : iso(endMs),
      url,
      mergedWithOpenFinding: false,
    });
    if (state === 'merged') mergers.set(`${repo}#${number}`, dev);
    // A reply or two on some PRs, so the demo has response times for Continuum.
    if (i % 3 === 0 || state === 'merged') {
      const replies = state === 'merged' ? 2 : 1;
      let at = createdMs;
      for (let r = 0; r < replies; r++) {
        at = Math.min(at + rng.int(1, 20) * HOUR, nowMs);
        const id = ++replyId;
        raw.push({
          id,
          kind: 'conversation',
          repo,
          prNumber: number,
          author: dev,
          authorType: 'User',
          body: rng.pick(['Looking at the change.', 'Checked the test, this looks right.', 'Will review it tomorrow.']),
          createdAt: iso(at),
          updatedAt: iso(at),
          url: `${url}#issuecomment-${id}`,
        });
      }
    }
  });
  for (const th of buildPullRequestThreads(pulls, raw, DEMO_TOOLS)) {
    const finding = parseToolComment(th.tool, th.comments[0]!.body, tool.rules, th.path);
    const pr = prs.find((p) => p.repo === th.repo && p.number === th.prNumber)!;
    const merged = pr.state === 'merged';
    threads.push({
      id: th.id,
      repo: th.repo,
      prNumber: th.prNumber,
      kind: th.kind,
      path: th.path,
      line: th.line,
      findingType: finding.type,
      severity: finding.severity,
      resolved: merged,
      resolvedBy: merged ? mergers.get(`${th.repo}#${th.prNumber}`)! : null,
      resolvedByKind: merged ? 'person' : null,
      outdated: false,
      firstDevReplyAt: th.firstDevReplyAt,
      resolvedAt: merged ? pr.mergedAt : null,
      createdAt: th.comments[0]!.createdAt,
      tool: th.tool,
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
}

const GITLAB_MR_TOPICS = ['Add retry to the webhook client', 'Upgrade runtime image', 'Tighten session handling', 'Extract pricing rules'];
/** Planned outcome per synthetic merge request: 2 repos x 4 MRs. */
const GITLAB_STATES: DemoPullRequest['state'][] = ['merged', 'open', 'merged', 'closed', 'open', 'merged', 'merged', 'open'];
/**
 * Adds synthetic GitLab merge requests and their threads in two `gitlab.com/demo-group/*` projects, with its own
 * PRNG (`seed + 3`) and after every other generator, so no earlier data changes. Aikido and the other tools post
 * as access-token bots without the `[bot]` suffix (`authorType: 'Bot'`, as the GitLab sync reports `author.bot`).
 * Returns the two demo repositories.
 */
function appendGitlabMergeRequests(
  seed: number,
  nowMs: number,
  prs: DemoPullRequest[],
  threads: DemoThread[],
  comments: DemoComment[],
): DemoRepo[] {
  const rng = createRng(seed);
  const iso = (ms: number) => new Date(ms).toISOString();
  const raw: GithubComment[] = [];
  const meta = new Map<string, { resolved: boolean; kind: 'aikido' | 'person'; by: string; at: string }>();
  const mrs: DemoPullRequest[] = [];
  let id = 120_000;
  GITLAB_STATES.forEach((state, i) => {
    const repo = DEMO_GITLAB_REPOS[i % DEMO_GITLAB_REPOS.length]!;
    const number = 1 + Math.floor(i / DEMO_GITLAB_REPOS.length);
    const createdMs = nowMs - rng.int(3, 60) * DAY - rng.int(0, 23) * HOUR;
    const endMs = Math.min(createdMs + rng.int(1, 8) * DAY, nowMs);
    const url = `https://gitlab.example/${repo.split('/').slice(1).join('/')}/-/merge_requests/${number}`;
    mrs.push({
      repo,
      number,
      title: `${GITLAB_MR_TOPICS[i % GITLAB_MR_TOPICS.length]} !${number}`,
      author: rng.pick(DEV_LOGINS),
      state,
      baseRef: 'main',
      createdAt: iso(createdMs),
      mergedAt: state === 'merged' ? iso(endMs) : null,
      closedAt: state === 'open' ? null : iso(endMs),
      url,
      mergedWithOpenFinding: false,
    });
  });

  // Aikido inline discussions: 1 or 2 per merge request.
  for (const mr of mrs) {
    const count = rng.int(1, 2);
    for (let t = 0; t < count; t++) {
      const type = rng.pick(TYPES);
      const severity = rng.pick(SEVERITIES);
      const tpl = rng.pick(TYPE_TEMPLATES[type]!);
      const line = rng.int(1, 300);
      const rootId = ++id;
      const rootMs = Math.min(Date.parse(mr.createdAt) + rng.int(1, 6) * HOUR, nowMs);
      raw.push({
        id: rootId,
        kind: 'inline',
        repo: mr.repo,
        prNumber: mr.number,
        author: DEMO_GITLAB_AIKIDO_LOGIN,
        authorType: 'Bot',
        body: `**${SEVERITY_WORD[severity]}** | ${tpl.text}`,
        createdAt: iso(rootMs),
        updatedAt: iso(rootMs),
        inReplyToId: null,
        path: tpl.path,
        line,
        url: `${mr.url}#note_${rootId}`,
      });
      let lastMs = rootMs;
      if (rng.chance(0.65)) {
        lastMs = Math.min(rootMs + rng.int(1, 30) * HOUR, nowMs);
        const replyId = ++id;
        raw.push({
          id: replyId,
          kind: 'inline',
          repo: mr.repo,
          prNumber: mr.number,
          author: mr.author,
          authorType: 'User',
          body: rng.pick(['Reviewed, I will fix it.', 'False positive in this case.', 'We will handle it in another MR.']),
          createdAt: iso(lastMs),
          updatedAt: iso(lastMs),
          inReplyToId: rootId,
          path: tpl.path,
          line,
          url: `${mr.url}#note_${replyId}`,
        });
      }
      const byBot = rng.chance(0.35);
      meta.set(`${mr.repo}#${mr.number}:inline:${rootId}`, {
        resolved: rng.chance(mr.state === 'open' ? 0.3 : 0.6),
        kind: byBot ? 'aikido' : 'person',
        by: byBot ? DEMO_GITLAB_AIKIDO_LOGIN : mr.author,
        at: iso(Math.min(lastMs + rng.int(1, 48) * HOUR, nowMs)),
      });
    }
  }

  // Summary comments of Snyk and SonarQube Cloud: one per (merge request, tool), sometimes with a reply.
  const conversation = (login: string, indexes: number[], body: (n: number) => string) => {
    indexes.forEach((mrIndex, n) => {
      const mr = mrs[mrIndex]!;
      const botId = ++id;
      const botMs = Math.min(Date.parse(mr.createdAt) + rng.int(1, 6) * HOUR, nowMs);
      raw.push({
        id: botId,
        kind: 'conversation',
        repo: mr.repo,
        prNumber: mr.number,
        author: login,
        authorType: 'Bot',
        body: body(n),
        createdAt: iso(botMs),
        updatedAt: iso(botMs),
        url: `${mr.url}#note_${botId}`,
      });
      if (rng.chance(0.5)) {
        const devId = ++id;
        const devMs = Math.min(botMs + rng.int(1, 30) * HOUR, nowMs);
        raw.push({
          id: devId,
          kind: 'conversation',
          repo: mr.repo,
          prNumber: mr.number,
          author: mr.author,
          authorType: 'User',
          body: rng.pick(['Looking into it.', 'Known issue, tracked separately.']),
          createdAt: iso(devMs),
          updatedAt: iso(devMs),
          url: `${mr.url}#note_${devId}`,
        });
      }
    });
  };
  conversation(DEMO_GITLAB_SNYK_LOGIN, [0, 2, 5, 7], (n) =>
    n === 2 ? snykBody(true, 0, 0, 0) : snykBody(false, rng.int(0, 3), rng.int(0, 3), rng.int(1, 9)),
  );
  conversation(DEMO_GITLAB_SONAR_LOGIN, [1, 3, 6], (n) => (n === 2 ? sonarBody(true, []) : sonarBody(false, rng.pick(SONAR_FAILURES))));

  const byId = new Map(DEMO_TOOLS.map((t) => [t.id, t]));
  const built = [...buildInlineThreads(raw, DEMO_TOOLS), ...buildConversationThreads(raw, DEMO_TOOLS)];
  for (const th of built) {
    const tool = byId.get(th.tool)!;
    const finding = parseToolComment(th.tool, th.comments[0]!.body, tool.rules, th.path);
    const m = meta.get(th.id);
    const resolved = th.kind === 'inline' && !!m?.resolved;
    threads.push({
      id: th.id,
      repo: th.repo,
      prNumber: th.prNumber,
      kind: th.kind,
      path: th.path,
      line: th.line,
      findingType: finding.type,
      severity: finding.severity,
      resolved,
      resolvedBy: resolved ? m!.by : null,
      resolvedByKind: resolved ? m!.kind : null,
      outdated: false,
      firstDevReplyAt: th.firstDevReplyAt,
      resolvedAt: resolved ? m!.at : null,
      createdAt: th.comments[0]!.createdAt,
      tool: th.tool,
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
  prs.push(...mrs);
  return DEMO_GITLAB_REPOS.map((fullName) => ({
    fullName,
    archived: false,
    included: true,
    accessState: 'ok',
    lastSyncOkAt: iso(nowMs - HOUR),
    syncState: 'ok',
    cursor: null,
  }));
}
