import { DEPENDENCY_UPDATE_TYPE } from './parser';
import type { ParsedFinding, Severity } from './types';

/** One package version change in a Dependabot pull request. */
export interface Bump {
  name: string;
  from: string;
  to: string;
}
/** One advisory entry for a package, as GitHub's security vulnerability data gives it. */
export interface Vulnerability {
  ghsaId: string;
  /** GitHub advisory severity: LOW, MODERATE, HIGH or CRITICAL. */
  severity: string;
  /** For example `>= 5.1, < 5.1.9`, `< 2.0.0` or `= 1.2.3`. */
  vulnerableVersionRange: string;
  withdrawn?: boolean;
}

/** Most packages read from one PR; grouped updates can list dozens. */
export const MAX_BUMPS = 30;
const VERSION = String.raw`v?(\d[\w.+-]*)`;
/** npm scopes (`@babel/core`), PyPI dots and Maven `group:artifact` (`io.sentry:sentry`). */
const NAME = String.raw`(@?[\w][\w.\-/@:]*)`;
/** `Bumps [django](https://...) from 5.1.8 to 5.1.9.` or `Bumps django from 5.1.8 to 5.1.9`. */
const BUMPS_LINE = new RegExp(String.raw`\bBumps \[?${NAME}\]?(?:\([^)]*\))? from ${VERSION} to ${VERSION}`, 'gi');
/** Grouped bodies: `Updates \`axios\` from 1.6.0 to 1.7.4`. */
const UPDATES_LINE = new RegExp(String.raw`\bUpdates \x60${NAME}\x60 from ${VERSION} to ${VERSION}`, 'gi');
/** Grouped table rows: `| [axios](https://...) | \`1.6.0\` | \`1.7.4\` |`. */
const TABLE_ROW = new RegExp(String.raw`^\|\s*\[?${NAME}\]?(?:\([^)]*\))?\s*\|\s*\x60${VERSION}\x60\s*\|\s*\x60${VERSION}\x60\s*\|`, 'gim');
/** Title: `chore(deps): bump nanoid from 3.3.11 to 3.3.20 in /src`. */
const TITLE = new RegExp(String.raw`\bbump ${NAME} from ${VERSION} to ${VERSION}`, 'i');

/** Strips trailing punctuation by hand: `/[.,;:)]+$/` retries from every position and is quadratic on a long run of dots. */
const clean = (v: string) => {
  let end = v.length;
  while (end > 0 && '.,;:)'.includes(v[end - 1]!)) end--;
  return v.slice(0, end);
};
/** Packages and versions a Dependabot PR changes, read from its body (single, grouped or table form) and title. */
export function dependabotBumps(title: string | null | undefined, body: string | null | undefined): Bump[] {
  const out = new Map<string, Bump>();
  const add = (name: string, from: string, to: string) => {
    const b = { name: name.trim(), from: clean(from), to: clean(to) };
    if (b.name && b.from && b.to && b.from !== b.to && !out.has(b.name) && out.size < MAX_BUMPS) out.set(b.name, b);
  };
  const text = typeof body === 'string' ? body : '';
  for (const re of [BUMPS_LINE, UPDATES_LINE, TABLE_ROW]) for (const m of text.matchAll(re)) add(m[1]!, m[2]!, m[3]!);
  if (out.size === 0 && typeof title === 'string') {
    const m = TITLE.exec(title);
    if (m) add(m[1]!, m[2]!, m[3]!);
  }
  return [...out.values()];
}

/**
 * Compares versions segment by segment: numbers numerically, and a pre-release (`1.0.0-rc.1`, `6.0a1`) before its
 * release. Good enough for the npm, PyPI, RubyGems, Maven and Go versions Dependabot proposes.
 */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) => {
    const [core, pre] = v.replace(/^v/i, '').split(/[+]/)[0]!.split(/-(.*)/s) as [string, string | undefined];
    // PyPI pre-releases have no dash: 6.0a1, 6.0rc2.
    const py = /^([\d.]+)([a-z][\s\S]*)$/i.exec(core);
    return { nums: (py ? py[1]! : core).split('.').filter(Boolean).map((x) => (/^\d+$/.test(x) ? Number(x) : NaN)), pre: py ? py[2]! : pre ?? '' };
  };
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < Math.max(pa.nums.length, pb.nums.length); i++) {
    const x = pa.nums[i] ?? 0;
    const y = pb.nums[i] ?? 0;
    if (Number.isNaN(x) || Number.isNaN(y)) continue;
    if (x !== y) return x < y ? -1 : 1;
  }
  if (pa.pre === pb.pre) return 0;
  if (!pa.pre) return 1;
  if (!pb.pre) return -1;
  return pa.pre < pb.pre ? -1 : 1;
}

/** Whether `version` falls in a range such as `>= 5.1, < 5.1.9`. An unreadable range matches nothing. */
export function inRange(version: string, range: string): boolean {
  const parts = range.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return false;
  return parts.every((p) => {
    const m = /^(>=|<=|>|<|=)?\s*(\S+)$/.exec(p);
    if (!m) return false;
    const c = compareVersions(version, m[2]!);
    switch (m[1] ?? '=') {
      case '>=': return c >= 0;
      case '>': return c > 0;
      case '<=': return c <= 0;
      case '<': return c < 0;
      default: return c === 0;
    }
  });
}

const SEVERITY: Record<string, Severity> = { CRITICAL: 'critical', HIGH: 'high', MODERATE: 'medium', MEDIUM: 'medium', LOW: 'low' };
const ORDER: Severity[] = ['critical', 'high', 'medium', 'low'];

/** Advisories the bump fixes: they affect the old version and no longer affect the new one. */
export function fixedAdvisories(bump: Bump, vulns: readonly Vulnerability[]): Vulnerability[] {
  return vulns.filter((v) => !v.withdrawn && inRange(bump.from, v.vulnerableVersionRange) && !inRange(bump.to, v.vulnerableVersionRange));
}

/**
 * Finding of a Dependabot PR from the advisories it fixes: the highest advisory severity, typed `dependencies`.
 * A PR that fixes none is a routine update (`dependency_update`, kept out of the finding metrics).
 */
export function dependabotFinding(bumps: readonly Bump[], vulnsByName: ReadonlyMap<string, readonly Vulnerability[]>): ParsedFinding & { advisories: string[] } {
  const ids = new Set<string>();
  let best: number | null = null;
  for (const b of bumps) {
    for (const v of fixedAdvisories(b, vulnsByName.get(b.name) ?? [])) {
      ids.add(v.ghsaId);
      const i = ORDER.indexOf(SEVERITY[v.severity.toUpperCase()] ?? 'low');
      if (best === null || i < best) best = i;
    }
  }
  if (best === null) return { type: DEPENDENCY_UPDATE_TYPE, severity: 'info', advisories: [] };
  return { type: 'dependencies', severity: ORDER[best]!, advisories: [...ids].sort() };
}
/** Dependabot branch folder (`dependabot/<folder>/...`) to GitHub advisory ecosystem. */
const ECOSYSTEMS: Record<string, string> = {
  npm_and_yarn: 'NPM',
  bun: 'NPM',
  pip: 'PIP',
  pipenv: 'PIP',
  poetry: 'PIP',
  uv: 'PIP',
  bundler: 'RUBYGEMS',
  maven: 'MAVEN',
  gradle: 'MAVEN',
  go_modules: 'GO',
  composer: 'COMPOSER',
  nuget: 'NUGET',
  cargo: 'RUST',
  github_actions: 'ACTIONS',
  pub: 'PUB',
  hex: 'ERLANG',
  mix: 'ERLANG',
  swift: 'SWIFT',
};
/** Advisory ecosystem of a Dependabot PR from its head branch, or null when the branch does not say. */
export function dependabotEcosystem(headRef: string | null | undefined): string | null {
  const m = /^dependabot\/([^/]+)\//.exec(headRef ?? '');
  return m ? (ECOSYSTEMS[m[1]!.toLowerCase()] ?? null) : null;
}
