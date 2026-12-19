import { describe, expect, it } from 'vitest';
import { compareVersions, dependabotBumps, dependabotEcosystem, dependabotFinding, fixedAdvisories, inRange, MAX_BUMPS, type Vulnerability } from './dependabot';

describe('dependabotBumps', () => {
  it('reads the single-package body', () => {
    const body = 'Bumps [django](https://github.com/django/django) from 5.1.8 to 5.1.9.\n<details>...</details>';
    expect(dependabotBumps('Bump django from 5.1.8 to 5.1.9', body)).toEqual([{ name: 'django', from: '5.1.8', to: '5.1.9' }]);
  });

  it('reads scoped npm names and grouped `Updates` lines', () => {
    const body = [
      'Bumps the npm_and_yarn group with 2 updates in the / directory: ...',
      'Updates `@babel/traverse` from 7.22.5 to 7.23.2',
      '- [Release notes](https://github.com/babel/babel/releases)',
      'Updates `axios` from 1.6.0 to 1.7.4',
    ].join('\n');
    expect(dependabotBumps('chore(deps): bump the npm_and_yarn group', body)).toEqual([
      { name: '@babel/traverse', from: '7.22.5', to: '7.23.2' },
      { name: 'axios', from: '1.6.0', to: '1.7.4' },
    ]);
  });

  it('reads grouped table rows', () => {
    const body = ['| Package | From | To |', '| --- | --- | --- |', '| [nanoid](https://github.com/ai/nanoid) | `3.3.11` | `3.3.20` |', '| lodash | `4.17.20` | `4.17.21` |'].join('\n');
    expect(dependabotBumps(null, body)).toEqual([
      { name: 'nanoid', from: '3.3.11', to: '3.3.20' },
      { name: 'lodash', from: '4.17.20', to: '4.17.21' },
    ]);
  });

  it('reads Maven group:artifact names', () => {
    expect(dependabotBumps('build: bump io.sentry:sentry from 8.19.1 to 8.25.0', 'Bumps [io.sentry:sentry](https://github.com/getsentry/sentry-java) from 8.19.1 to 8.25.0.')).toEqual([
      { name: 'io.sentry:sentry', from: '8.19.1', to: '8.25.0' },
    ]);
    expect(dependabotBumps('Bump org.mockito:mockito-core from 5.12.0 to 5.14.1', '')).toEqual([{ name: 'org.mockito:mockito-core', from: '5.12.0', to: '5.14.1' }]);
  });
  it('falls back to the title when the body has nothing', () => {
    expect(dependabotBumps('chore(deps): bump nanoid from 3.3.11 to 3.3.20 in /src', '')).toEqual([{ name: 'nanoid', from: '3.3.11', to: '3.3.20' }]);
    expect(dependabotBumps('Bump requests from v2.31.0 to v2.32.0', null)).toEqual([{ name: 'requests', from: '2.31.0', to: '2.32.0' }]);
  });

  it('ignores unchanged versions, duplicates and non-Dependabot text', () => {
    const body = 'Bumps [a](x) from 1.0.0 to 1.0.0.\nBumps [b](x) from 1.0.0 to 1.1.0.\nUpdates `b` from 1.0.0 to 1.1.0';
    expect(dependabotBumps('', body)).toEqual([{ name: 'b', from: '1.0.0', to: '1.1.0' }]);
    expect(dependabotBumps('Fix login', 'Refactor the session code.')).toEqual([]);
  });

  it('caps the number of packages', () => {
    const body = Array.from({ length: MAX_BUMPS + 5 }, (_, i) => `Updates \`p${i}\` from 1.0.0 to 1.0.1`).join('\n');
    expect(dependabotBumps('', body)).toHaveLength(MAX_BUMPS);
  });
});

describe('compareVersions', () => {
  it('compares numeric segments numerically', () => {
    expect(compareVersions('5.1.10', '5.1.9')).toBe(1);
    expect(compareVersions('5.1', '5.1.0')).toBe(0);
    expect(compareVersions('v2.0.0', '2.0.0')).toBe(0);
    expect(compareVersions('1.2.3', '1.10.0')).toBe(-1);
  });

  it('puts pre-releases before their release', () => {
    expect(compareVersions('6.0a1', '6.0')).toBe(-1);
    expect(compareVersions('6.0rc2', '6.0rc1')).toBe(1);
    expect(compareVersions('1.0.0-rc.1', '1.0.0')).toBe(-1);
    expect(compareVersions('1.0.0', '1.0.0-rc.1')).toBe(1);
    expect(compareVersions('1.0.0+build.5', '1.0.0')).toBe(0);
  });
});

describe('inRange', () => {
  it('handles GitHub advisory ranges', () => {
    expect(inRange('5.1.8', '>= 5.1, < 5.1.9')).toBe(true);
    expect(inRange('5.1.9', '>= 5.1, < 5.1.9')).toBe(false);
    expect(inRange('5.0.9', '>= 5.1, < 5.1.9')).toBe(false);
    expect(inRange('1.2.3', '= 1.2.3')).toBe(true);
    expect(inRange('1.2.4', '<= 1.2.3')).toBe(false);
    expect(inRange('3.3.11', '< 3.3.12')).toBe(true);
  });

  it('matches nothing for an unreadable range', () => {
    expect(inRange('1.0.0', '')).toBe(false);
    expect(inRange('1.0.0', '>= 1.0 junk')).toBe(false);
  });
});

const nanoid: Vulnerability[] = [
  { ghsaId: 'GHSA-aaaa', severity: 'HIGH', vulnerableVersionRange: '< 3.3.12' },
  { ghsaId: 'GHSA-bbbb', severity: 'HIGH', vulnerableVersionRange: '>= 3.0.0, < 3.3.15' },
  { ghsaId: 'GHSA-cccc', severity: 'HIGH', vulnerableVersionRange: '< 3.3.20' },
  { ghsaId: 'GHSA-old', severity: 'MODERATE', vulnerableVersionRange: '< 3.1.31' },
  { ghsaId: 'GHSA-wd', severity: 'CRITICAL', vulnerableVersionRange: '< 4.0.0', withdrawn: true },
];
const django: Vulnerability[] = [
  { ghsaId: 'GHSA-8j24-cjrq-gr2m', severity: 'MODERATE', vulnerableVersionRange: '>= 5.1, < 5.1.9' },
  { ghsaId: 'GHSA-later', severity: 'HIGH', vulnerableVersionRange: '>= 5.1, < 5.1.12' },
];

describe('fixedAdvisories', () => {
  it('keeps advisories that affect the old version but not the new one', () => {
    expect(fixedAdvisories({ name: 'nanoid', from: '3.3.11', to: '3.3.20' }, nanoid).map((v) => v.ghsaId)).toEqual(['GHSA-aaaa', 'GHSA-bbbb', 'GHSA-cccc']);
    expect(fixedAdvisories({ name: 'django', from: '5.1.8', to: '5.1.9' }, django).map((v) => v.ghsaId)).toEqual(['GHSA-8j24-cjrq-gr2m']);
  });
});

describe('dependabotFinding', () => {
  const vulns = new Map([
    ['nanoid', nanoid],
    ['django', django],
  ]);

  it('uses the highest fixed advisory severity', () => {
    expect(dependabotFinding([{ name: 'nanoid', from: '3.3.11', to: '3.3.20' }], vulns)).toEqual({
      type: 'dependencies',
      severity: 'high',
      advisories: ['GHSA-aaaa', 'GHSA-bbbb', 'GHSA-cccc'],
    });
    expect(dependabotFinding([{ name: 'django', from: '5.1.8', to: '5.1.9' }], vulns)).toMatchObject({ type: 'dependencies', severity: 'medium' });
  });

  it('combines the packages of a grouped PR', () => {
    const f = dependabotFinding(
      [
        { name: 'django', from: '5.1.8', to: '5.1.9' },
        { name: 'nanoid', from: '3.3.11', to: '3.3.12' },
      ],
      vulns,
    );
    expect(f).toEqual({ type: 'dependencies', severity: 'high', advisories: ['GHSA-8j24-cjrq-gr2m', 'GHSA-aaaa'] });
  });

  it('marks a PR that fixes no advisory as a routine update', () => {
    expect(dependabotFinding([{ name: 'left-pad', from: '1.0.0', to: '1.1.0' }], vulns)).toEqual({ type: 'dependency_update', severity: 'info', advisories: [] });
    expect(dependabotFinding([], vulns)).toMatchObject({ type: 'dependency_update' });
  });
});

describe('dependabotEcosystem', () => {
  it('maps the branch folder to the advisory ecosystem', () => {
    expect(dependabotEcosystem('dependabot/npm_and_yarn/nanoid-3.3.20')).toBe('NPM');
    expect(dependabotEcosystem('dependabot/pip/django-5.1.9')).toBe('PIP');
    expect(dependabotEcosystem('dependabot/gradle/com.fasterxml.jackson.core-jackson-databind-2.15.0')).toBe('MAVEN');
    expect(dependabotEcosystem('dependabot/docker/node-22')).toBeNull();
    expect(dependabotEcosystem('feature/x')).toBeNull();
    expect(dependabotEcosystem(null)).toBeNull();
  });
});
describe('linear-time parsing of hostile text', () => {
  const fast = (run: () => void) => {
    const t0 = Date.now();
    run();
    expect(Date.now() - t0).toBeLessThan(500);
  };
  it('strips trailing punctuation from versions, and only from the end', () => {
    expect(dependabotBumps(null, 'Bumps django from 5.1.8 to 5.1.9.')).toEqual([{ name: 'django', from: '5.1.8', to: '5.1.9' }]);
    expect(dependabotBumps(null, 'Bumps django from 5.1.8. to 5.1.9..')).toEqual([{ name: 'django', from: '5.1.8', to: '5.1.9' }]);
  });
  it('stays fast on a version that is a very long run of dots', () => {
    fast(() => dependabotBumps(null, `Bumps django from 1${'.'.repeat(60_000)} to 2${'.'.repeat(60_000)}x`));
  });
  it('stays fast when comparing odd versions', () => {
    fast(() => compareVersions(`1${'.a'.repeat(30_000)}`, `1.${'1a'.repeat(30_000)}`));
    expect(compareVersions('6.0\na1', '6.0')).toBeLessThanOrEqual(0);
  });
});
