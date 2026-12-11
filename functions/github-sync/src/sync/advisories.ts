import { dependabotFinding, type Bump, type ParsedFinding, type Vulnerability } from '@findingtrail/domain';
import type { GithubClient } from '../github/client';

/** GitHub advisory data for one package name. The `package` argument matches names case-insensitively. */
const QUERY = `query($p:String!,$e:SecurityAdvisoryEcosystem,$after:String){
  securityVulnerabilities(package:$p, ecosystem:$e, first:100, after:$after){
    pageInfo { hasNextPage endCursor }
    nodes { package { ecosystem name } vulnerableVersionRange advisory { ghsaId severity withdrawnAt } }
  }
}`;
interface Page {
  securityVulnerabilities: {
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
    nodes: { package: { ecosystem: string; name: string }; vulnerableVersionRange: string; advisory: { ghsaId: string; severity: string; withdrawnAt: string | null } }[];
  };
}
/** Popular packages (django) have several hundred entries; more pages than this is treated as a failed lookup. */
export const MAX_ADVISORY_PAGES = 8;
/** Advisories change slowly; a warm Lambda reuses answers for this long. */
const TTL_MS = 60 * 60 * 1000;
const MAX_CACHED = 2000;
const cache = new Map<string, { at: number; vulns: Vulnerability[] }>();
const ECOSYSTEMS = new Set(['ACTIONS', 'COMPOSER', 'ERLANG', 'GO', 'MAVEN', 'NPM', 'NUGET', 'PIP', 'PUB', 'RUBYGEMS', 'RUST', 'SWIFT']);

/** Clears the warm-container cache (tests). */
export function clearAdvisoryCache(): void {
  cache.clear();
}

async function packageVulns(gh: GithubClient, name: string, ecosystem: string | null, now: number): Promise<Vulnerability[]> {
  const eco = ecosystem && ECOSYSTEMS.has(ecosystem) ? ecosystem : null;
  const key = `${eco ?? '*'}:${name.toLowerCase()}`;
  const hit = cache.get(key);
  if (hit && now - hit.at < TTL_MS) return hit.vulns;
  const out: Vulnerability[] = [];
  let after: string | null = null;
  for (let page = 0; ; page++) {
    if (page >= MAX_ADVISORY_PAGES) throw new Error('advisory_pages_exceeded');
    const data: Page = await gh.graphql<Page>(QUERY, { p: name, e: eco, after });
    const sv = data.securityVulnerabilities;
    for (const n of sv.nodes) {
      out.push({ ghsaId: n.advisory.ghsaId, severity: n.advisory.severity, vulnerableVersionRange: n.vulnerableVersionRange, withdrawn: n.advisory.withdrawnAt !== null });
    }
    if (!sv.pageInfo.hasNextPage || !sv.pageInfo.endCursor) break;
    after = sv.pageInfo.endCursor;
  }
  if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value!);
  cache.set(key, { at: now, vulns: out });
  return out;
}

/**
 * Finding of a Dependabot PR from the advisories its bumps fix. Returns null when a lookup fails (the caller
 * keeps the comment-based finding), so a GitHub hiccup never turns a security fix into a routine update.
 * `guard` runs before each GitHub call and may throw to stop at the Lambda deadline; that error propagates.
 */
export async function dependabotAdvisoryFinding(
  gh: GithubClient,
  bumps: readonly Bump[],
  ecosystem: string | null,
  guard: () => void,
  log: (e: Record<string, unknown>) => void,
  now: () => number = Date.now,
): Promise<(ParsedFinding & { advisories: string[] }) | null> {
  if (!bumps.length) return null;
  const vulns = new Map<string, Vulnerability[]>();
  for (const b of bumps) {
    guard();
    try {
      vulns.set(b.name, await packageVulns(gh, b.name, ecosystem, now()));
    } catch (e) {
      log({ event: 'advisory_lookup_failed', error: e instanceof Error ? e.message : 'unknown' });
      return null;
    }
  }
  return dependabotFinding(bumps, vulns);
}
