import { describe, expect, it } from 'vitest';
import { DEFAULT_PARSER_RULES, NON_FINDING_TYPES, parseFinding, severityFromPrBody, severityFromPrTitle, withPrTitleSeverity } from './parser';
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
  it('gives Aikido AI code review comments without a severity badge info severity', () => {
    const body = [
      'The comment says only the lockfile-resolved local binary is trusted, but `run_tool` still runs a global binary when found.',
      '<details>',
      '<summary>Details</summary>',
      '',
      '**:sparkles: AI Reasoning**',
      '- The high risk path is reachable when the global binary exists.',
      '',
      '**:wrench: How do I fix it?**',
      'Trace execution paths carefully.',
      '</details>',
    ].join('\n');
    expect(parseFinding(body)).toEqual({ type: 'code_quality', severity: 'info' });
    expect(parseFinding(body, DEFAULT_PARSER_RULES, 'src/a.ts', 'snyk').severity).not.toBe('info');
    expect(parseFinding(`**SQL injection** - high severity\n${body}`).severity).toBe('high');
  });
  it('rates the Feedback-block variant of Aikido AI code review comments as info', () => {
    const body = [
      'The placeholder value in this file looks like temporary scaffolding and would break a real deployment.',
      '',
      '<details>',
      '<summary>Feedback</summary>',
      '',
      'Post a comment with the following structure to provide feedback on this finding:',
      '',
      '```',
      '@AikidoSec feedback: [FEEDBACK]',
      '```',
      '</details>',
    ].join('\n');
    expect(parseFinding(body, DEFAULT_PARSER_RULES, 'config/compute.tf')).toEqual({ type: 'iac', severity: 'info' });
    expect(parseFinding(body).severity).toBe('info');
    expect(parseFinding(body, DEFAULT_PARSER_RULES, 'a.ts', 'snyk').severity).not.toBe('info');
    expect(parseFinding(`**Hardcoded secret**\n${body}`).severity).toBe('unknown');
  });
  it('keeps human replies to Aikido threads unknown', () => {
    expect(parseFinding('why is this one not flagged?').severity).toBe('unknown');
    expect(parseFinding('Addressed in 07cf692: function broken down into smaller helpers').severity).toBe('unknown');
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
describe('AutoFix severity from the PR description', () => {
  // CVE table from Aikido-demo-apps/vulnerable-demo-app-1 PR #50 ("Fix 3 security issues ...").
  const body = [
    '| Issue | Severity | Description |',
    '| --- | --- | --- |',
    '| <pre>[CVE-2026-54466](https://app.us.aikido.dev/issues/1)</pre> | <pre>HIGH</pre> | [websocket-driver] integer overflow |',
    '| <pre>[CVE-2026-54490](https://app.us.aikido.dev/issues/2)</pre> | <pre>MEDIUM</pre> | [websocket-driver] size bypass |',
    '| <pre>[AIKIDO-2025-10745](https://app.us.aikido.dev/issues/3)</pre> | <pre>MEDIUM</pre> | [@babel/traverse] RCE |',
  ].join('\n');
  const autofix = { type: 'autofix', severity: 'unknown' as const };
  it('takes the highest severity in the CVE table', () => {
    expect(severityFromPrBody(body)).toBe('high');
    expect(withPrTitleSeverity(autofix, '[Aikido] Fix 3 security issues in websocket-driver, @babel/traverse', body)).toEqual({ type: 'autofix', severity: 'high' });
  });
  it('prefers the title, and stays unknown when neither gives a level', () => {
    expect(withPrTitleSeverity(autofix, '[Aikido] Fix 1 critical issue in cross-spawn', body).severity).toBe('critical');
    expect(withPrTitleSeverity(autofix, '[Aikido] Bump something', 'Updates the firewall.').severity).toBe('unknown');
    expect(severityFromPrBody(null)).toBeNull();
  });
  it('does not change findings that already have a severity or are not AutoFix', () => {
    expect(withPrTitleSeverity({ type: 'autofix', severity: 'low' }, null, body).severity).toBe('low');
    expect(withPrTitleSeverity({ type: 'sast', severity: 'unknown' }, null, body).severity).toBe('unknown');
  });
});

describe('Zen firewall update PRs', () => {
  // Real text of a conversation comment from Aikido Zen update PRs in a private repository.
  const comment =
    "Aikido's automated cron job opened a newer AutoFix. It updates Aikido Zen to the latest release: [\\[Aikido\\] Update Zen firewall to 1.9.0](https://github.com/o/r/pull/70)";
  it('parses the comment as zen_update with informational severity, ahead of autofix', () => {
    expect(parseFinding(comment)).toEqual({ type: 'zen_update', severity: 'info' });
    expect(parseFinding('[Aikido] Update Zen firewall to 1.8.46')).toEqual({ type: 'zen_update', severity: 'info' });
  });
  it('turns an autofix finding into zen_update from the PR title', () => {
    const autofix = { type: 'autofix', severity: 'unknown' as const };
    expect(withPrTitleSeverity(autofix, '[Aikido] Update Zen firewall to 1.8.46', 'Updates @aikidosec/firewall.')).toEqual({
      type: 'zen_update',
      severity: 'info',
    });
  });
  it('keeps regular AutoFix comments as autofix', () => {
    expect(parseFinding("Aikido's automated cron job opened a newer AutoFix. It fixes the same vulnerabilities: [\\[Aikido\\] Fix 12 security issues in x](https://github.com/o/r/pull/56)").type).toBe('autofix');
  });
});
describe('parseFinding for other tools', () => {
  it('only uses the tool rules: no Zen, code_quality or IaC-path heuristics', () => {
    expect(parseFinding('Please review this change.', DEFAULT_PARSER_RULES, 'main.tf', 'snyk')).toEqual({ type: 'unknown', severity: 'unknown' });
    expect(parseFinding('Please review this change.', DEFAULT_PARSER_RULES, 'main.tf')).toEqual({ type: 'iac', severity: 'unknown' });
    expect(parseFinding('Updates Aikido Zen', DEFAULT_PARSER_RULES, null, 'wiz').type).not.toBe('zen_update');
  });
  it('NON_FINDING_TYPES lists the types excluded from metrics', () => {
    expect(NON_FINDING_TYPES).toEqual(['zen_update', 'scan_passed', 'upgrade_risk', 'dependency_update', 'scan_error', 'status_update']);
  });
  it('an Aikido notice that it closed its AutoFix PR is a status update, not a finding', () => {
    expect(parseFinding('Closed by Aikido: a new AutoFix has been created → https://github.com/acme/a/pull/8')).toEqual({ type: 'status_update', severity: 'info' });
    expect(parseFinding('Closed by Aikido: a new AutoFix has been created', DEFAULT_PARSER_RULES, null, 'snyk').type).not.toBe('status_update');
  });
});
describe('Aikido AI review detection', () => {
  const plain = 'Looks like scaffolding.\n';
  it('needs the command text after the Feedback summary, in any letter case', () => {
    expect(parseFinding(`${plain}<SUMMARY> Feedback </SUMMARY>\n@AIKIDOSEC FEEDBACK: [x]`).severity).toBe('info');
    expect(parseFinding(`${plain}@AikidoSec feedback: [x]\n<summary>Feedback</summary>`).severity).not.toBe('info');
    expect(parseFinding(`${plain}<summary>Feedback</summary>\nno command here`).severity).not.toBe('info');
  });
  it('stays fast on a comment that repeats the Feedback summary and never has the command', () => {
    const t0 = Date.now();
    parseFinding(`${plain}${'<summary>Feedback</summary>'.repeat(20_000)}`);
    expect(Date.now() - t0).toBeLessThan(500);
  });
});
