import { describe, expect, it } from 'vitest';
import { parseFinding, severityFromPrTitle, withPrTitleSeverity } from './parser';
import noTypeSeverity from '../tests/fixtures/no-type-severity.json';
import inline from '../tests/fixtures/inline-with-replies.json';
describe('parseFinding', () => {
  it('extracts type and severity', () => {
    expect(parseFinding(inline[0].body)).toEqual({ type: 'sast', severity: 'high' });
  });
  it('returns unknown without throwing', () => {
    expect(parseFinding(undefined as unknown as string)).toEqual({ type: 'unknown', severity: 'unknown' });
    expect(parseFinding('')).toEqual({ type: 'unknown', severity: 'unknown' });
    expect(parseFinding('**Something new** - no label here')).toEqual({ type: 'unknown', severity: 'unknown' });
  });
  it('treats free text without a bold title as code quality, with unknown severity', () => {
    expect(parseFinding(noTypeSeverity[0].body)).toEqual({ type: 'code_quality', severity: 'unknown' });
  });
  it('uses configurable rules and ignores invalid regexes', () => {
    const rules = {
      types: [{ value: 'x', pattern: '(' }, { value: 'custom', pattern: 'foo' }],
      severities: [{ value: 'low' as const, pattern: 'bar' }],
    };
    expect(parseFinding('FOO bar', rules)).toEqual({ type: 'custom', severity: 'low' });
  });
});
// Openings of real comments from the public repo Aikido-demo-apps/vulnerable-demo-app-1.
describe('parseFinding on real Aikido comment formats', () => {
  const cases: [string, string | null, { type: string; severity: string }][] = [
    [
      "**Using v-html in Vue templates can lead to XSS attacks** - high severity\nUsing v-html can allow attacks to insert HTML into your page.",
      'src/App.vue',
      { type: 'sast', severity: 'high' },
    ],
    [
      '**Possible command injection via Process.Start** - critical severity\nOS command injection is a critical vulnerability.',
      'src/Task.cs',
      { type: 'sast', severity: 'critical' },
    ],
    [
      '**HTTP request might enable SSRF attack** - medium severity\nThis kind of attack is even more dangerous, a critical issue in some setups.',
      'index.js',
      { type: 'sast', severity: 'medium' },
    ],
    [
      '**AIKIDO-2026-963596 in @noble/hashes** - low severity\n`@noble/hashes` funnels caller-supplied options through a shared helper.',
      'package-lock.json',
      { type: 'dependencies', severity: 'low' },
    ],
    [
      '**DNSSEC is disabled** - high severity\nDNSSEC prevents attacks such as DNS cache poisoning.',
      'infra/dns.tf',
      { type: 'iac', severity: 'high' },
    ],
    [
      '**EC2 IAM roles vulnerable to SSRF attacks** - high severity\nIMDS is an internal AWS service.',
      'infra/ec2.tf',
      { type: 'iac', severity: 'high' },
    ],
    [
      '**Public bucket policy** - medium severity\nThe bucket allows reads from anyone.',
      'infra/storage.tf',
      { type: 'iac', severity: 'medium' },
    ],
    [
      'The MigratePlatformTask class violates single responsibility by combining task management and process execution.',
      'src/MigratePlatformTask.cs',
      { type: 'code_quality', severity: 'unknown' },
    ],
    [
      "Aikido's automated cron job opened a newer AutoFix. It fixes the same vulnerabilities and more: [\\[Aikido\\] Fix 1 critical issue in cross-spawn and 6 other issues](https://github.com/o/r/pull/55)",
      null,
      { type: 'autofix', severity: 'critical' },
    ],
    [
      "Aikido's automated cron job opened a newer AutoFix. It fixes the same vulnerabilities and more: [\\[Aikido\\] Fix 12 security issues in cross-spawn](https://github.com/o/r/pull/56)",
      null,
      { type: 'autofix', severity: 'unknown' },
    ],
  ];
  it.each(cases)('%s', (body, path, expected) => {
    expect(parseFinding(body, undefined, path)).toEqual(expected);
  });
});

describe('PR title severity fallback', () => {
  it('reads the severity from an AutoFix title', () => {
    expect(severityFromPrTitle('[Aikido] Fix 1 critical issue in cross-spawn and 6 other issues')).toBe('critical');
    expect(severityFromPrTitle('[Aikido] Fix 3 high issues in lodash')).toBe('high');
  });
  it('returns null when the title names no severity', () => {
    expect(severityFromPrTitle('[Aikido] Fix 12 security issues in cross-spawn')).toBeNull();
    expect(severityFromPrTitle(null)).toBeNull();
  });
  it('only fills in unknown severity of autofix findings', () => {
    const title = '[Aikido] Fix 1 critical issue in x';
    expect(withPrTitleSeverity({ type: 'autofix', severity: 'unknown' }, title)).toEqual({ type: 'autofix', severity: 'critical' });
    expect(withPrTitleSeverity({ type: 'autofix', severity: 'low' }, title)).toEqual({ type: 'autofix', severity: 'low' });
    expect(withPrTitleSeverity({ type: 'sast', severity: 'unknown' }, title)).toEqual({ type: 'sast', severity: 'unknown' });
    expect(withPrTitleSeverity({ type: 'autofix', severity: 'unknown' }, '[Aikido] Fix 12 security issues')).toEqual({ type: 'autofix', severity: 'unknown' });
  });
});
