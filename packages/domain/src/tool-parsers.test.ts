import { describe, expect, it } from 'vitest';
import { parseToolComment } from './tool-parsers';
import { DEFAULT_TOOLS } from './tools';
import wiz from '../tests/fixtures/tools/wiz.json';
import snyk from '../tests/fixtures/tools/snyk.json';
import sonarqube from '../tests/fixtures/tools/sonarqube.json';
import dependabot from '../tests/fixtures/tools/dependabot.json';
type Fixture = { name: string; body: string; path?: string };
const parse = (toolId: string, list: Fixture[], name: string) => {
  const f = list.find((x) => x.name === name);
  if (!f) throw new Error(`missing fixture ${name}`);
  return parseToolComment(toolId, f.body, DEFAULT_TOOLS.find((t) => t.id === toolId)!.rules, f.path);
};
describe('Wiz', () => {
  it('inline findings: type from the WizRule marker, severity from the badge', () => {
    expect(parse('wiz', wiz, 'wiz-inline-vulnerability')).toEqual({ type: 'dependencies', severity: 'critical' });
    expect(parse('wiz', wiz, 'wiz-inline-iac')).toEqual({ type: 'iac', severity: 'medium' });
    expect(parse('wiz', wiz, 'wiz-inline-license')).toMatchObject({ type: 'licenses' });
    expect(parse('wiz', wiz, 'wiz-inline-patch')).toMatchObject({ type: 'dependencies' });
  });
  it('summary: highest severity and the scanner row that has it', () => {
    expect(parse('wiz', wiz, 'wiz-summary-findings')).toEqual({ type: 'dependencies', severity: 'medium' });
    expect(parse('wiz', wiz, 'wiz-summary-mixed-info')).toEqual({ type: 'dependencies', severity: 'high' });
  });
  it('summary with no findings is scan_passed', () => {
    expect(parse('wiz', wiz, 'wiz-summary-zero')).toEqual({ type: 'scan_passed', severity: 'info' });
  });
});
describe('Snyk', () => {
  it('passed summary is scan_passed', () => {
    expect(parse('snyk', snyk, 'snyk-passed')).toEqual({ type: 'scan_passed', severity: 'info' });
  });
  it('failed summary: highest nonzero severity with the type of its engine', () => {
    expect(parse('snyk', snyk, 'snyk-failed-one-engine')).toEqual({ type: 'dependencies', severity: 'high' });
    expect(parse('snyk', snyk, 'snyk-failed-critical')).toEqual({ type: 'dependencies', severity: 'critical' });
    // Open Source 0/3/2/0 and Licenses 0/0/12/0: high wins over the larger medium count.
    expect(parse('snyk', snyk, 'snyk-failed-multi-engine')).toEqual({ type: 'dependencies', severity: 'high' });
  });
  it('a license-only failure is typed licenses', () => {
    const body = '### :no_entry: **Snyk checks have failed. 2 issues have been found so far.**\n\n| Status | Scan Engine | Critical | High | Medium | Low | Total (2) |\n|---|---|---|---|---|---|---|\n| :white_check_mark: | Open Source Security| 0 | 0 | 0 | 0 | [ 0 issues](x) |\n| :no_entry: | Licenses| 0 | 0 | 2 | 0 | [ 2 issues](x) |';
    expect(parseToolComment('snyk', body)).toEqual({ type: 'licenses', severity: 'medium' });
  });
  it('older layout with one row per severity', () => {
    const rows = (h: number, m: number) =>
      `### :no_entry: **Snyk checks have failed. ${h + m} issues have been found so far.**\n| Icon     | Severity | Issues  |\n| -------- | -------- | ------- |\n| ![](https://x/severity-critical.svg) | Critical | 0 |\n| ![](https://x/severity-high.svg) | ${h ? `**High** | **${h}**` : 'High | 0'} |\n| ![](https://x/severity-medium.svg) | ${m ? `**Medium** | **${m}**` : 'Medium | 0'} |\n| ![](https://x/severity-low.svg) | Low | 0 |\n`;
    const security = ':no_entry: **security/snyk** check is complete. 8 issues have been found. [(View Details)](x)\n:white_check_mark: **license/snyk** check is complete. No issues have been found. [(View Details)](x)';
    expect(parseToolComment('snyk', rows(2, 6) + security)).toEqual({ type: 'dependencies', severity: 'high' });
    const license = ':white_check_mark: **security/snyk** check is complete. No issues have been found.\n:no_entry: **license/snyk** check is complete. 3 issues have been found.';
    expect(parseToolComment('snyk', rows(0, 3) + license)).toEqual({ type: 'licenses', severity: 'medium' });
    expect(parseToolComment('snyk', rows(0, 0))).toEqual({ type: 'unknown', severity: 'unknown' });
  });
  it('a Merge Risk review is an upgrade risk, not a finding', () => {
    expect(parse('snyk', snyk, 'snyk-merge-risk')).toEqual({ type: 'upgrade_risk', severity: 'info' });
    for (const level of ['High', 'Medium', 'Low']) {
      expect(parseToolComment('snyk', `![Merge Risk: ${level}](https://img.shields.io/badge/x) This upgrade includes breaking changes.`)).toEqual({ type: 'upgrade_risk', severity: 'info' });
    }
  });
  it('an incomplete scan with no issues is a scan error, not a finding', () => {
    const body = '### :warning: **Snyk checks are incomplete.**\n\n| Status | Scan Engine | Critical | High | Medium | Low | Total (0) |\n|---|---|---|---|---|---|---|\n| :warning: | Open Source Security| 0 | 0 | 0 | 0 | [ See details ](x) |\n| :end: | Licenses| 0 | 0 | 0 | 0 | [ 0 issues](x) |';
    expect(parseToolComment('snyk', body)).toEqual({ type: 'scan_error', severity: 'info' });
  });
  it('an incomplete scan that lists issues from another engine is parsed like a failed scan', () => {
    const body = '### :warning: **Snyk checks are incomplete.**\n\n| Status | Scan Engine | Critical | High | Medium | Low | Total (3) |\n|---|---|---|---|---|---|---|\n| :warning: | Open Source Security| 0 | 0 | 0 | 0 | [ See details ](x) |\n| :no_entry: | Licenses| 0 | 0 | 2 | 1 | [ 3 issues](x) |';
    expect(parseToolComment('snyk', body)).toEqual({ type: 'licenses', severity: 'medium' });
  });
  it('other comments stay unknown', () => {
    expect(parseToolComment('snyk', 'Thanks, merging now.')).toEqual({ type: 'unknown', severity: 'unknown' });
  });
});
describe('SonarQube Cloud', () => {
  it('passed in both footers is scan_passed', () => {
    expect(parse('sonarqube', sonarqube, 'sonar-passed-new').type).toBe('scan_passed');
    expect(parse('sonarqube', sonarqube, 'sonar-passed-old').type).toBe('scan_passed');
  });
  it('failed gate: type from the failed conditions, severity from issues, ratings and hotspots', () => {
    expect(parse('sonarqube', sonarqube, 'sonar-failed-coverage')).toEqual({ type: 'code_quality', severity: 'info' });
    expect(parse('sonarqube', sonarqube, 'sonar-failed-hotspot')).toEqual({ type: 'sast', severity: 'medium' });
    expect(parse('sonarqube', sonarqube, 'sonar-failed-issues')).toEqual({ type: 'code_quality', severity: 'critical' });
    expect(parse('sonarqube', sonarqube, 'sonar-failed-ratings').type).toBe('sast');
  });
  const gateOf = (...c: string[]) => `## **Quality Gate failed**  \nFailed conditions  \n${c.map((x) => `[${x}](x) (required ≤ 0)`).join('  \n')}`;
  it('maps rating letters as SonarQube defines them', () => {
    expect(parseToolComment('sonarqube', gateOf('E Security Rating on New Code'))).toEqual({ type: 'sast', severity: 'critical' });
    expect(parseToolComment('sonarqube', gateOf('D Security Rating on New Code'))).toEqual({ type: 'sast', severity: 'high' });
    expect(parseToolComment('sonarqube', gateOf('C Reliability Rating on New Code'))).toEqual({ type: 'code_quality', severity: 'medium' });
    expect(parseToolComment('sonarqube', gateOf('B Maintainability Rating on New Code'))).toEqual({ type: 'code_quality', severity: 'low' });
  });
  it('takes the highest signal and keeps the security type', () => {
    expect(parseToolComment('sonarqube', gateOf('55.6% Coverage on New Code', 'C Security Rating on New Code', 'E Reliability Rating on New Code'))).toEqual({ type: 'sast', severity: 'critical' });
    expect(parseToolComment('sonarqube', gateOf('3 Security Hotspots', 'B Maintainability Rating on New Code'))).toEqual({ type: 'sast', severity: 'medium' });
  });
  it('coverage or duplication alone is informational; an unrated issue count stays unknown', () => {
    expect(parseToolComment('sonarqube', gateOf('12.0% Duplication on New Code'))).toEqual({ type: 'code_quality', severity: 'info' });
    expect(parseToolComment('sonarqube', gateOf('2 New issues'))).toEqual({ type: 'code_quality', severity: 'unknown' });
    expect(parseToolComment('sonarqube', gateOf('2 New issues', '40% Coverage on New Code'))).toEqual({ type: 'code_quality', severity: 'info' });
  });
  it('a failed analysis is a scan error, not a finding', () => {
    expect(parseToolComment('sonarqube', '❌ The last analysis has failed. [See analysis details on SonarQube Cloud](x)')).toEqual({ type: 'scan_error', severity: 'info' });
  });
  it('maps Major to medium and Minor to low', () => {
    const gate = (c: string) => `## **Quality Gate failed**  \nFailed conditions  \n[${c}](x) (required ≤ 0)`;
    expect(parseToolComment('sonarqube', gate('3 New Major Issues')).severity).toBe('medium');
    expect(parseToolComment('sonarqube', gate('2 New Minor Issues')).severity).toBe('low');
  });
});
describe('Dependabot', () => {
  it('a comment is a dependencies item of unknown severity', () => {
    expect(parse('dependabot', dependabot, 'dependabot-superseded')).toEqual({ type: 'dependencies', severity: 'unknown' });
  });
});
describe('Continuum', () => {
  it('reads severity and type from the PR description', () => {
    const body = 'Invented fix.\n\n## Risk assessment\n**Severity: High**\n';
    expect(parseToolComment('continuum', body)).toEqual({ type: 'sast', severity: 'high' });
    expect(parseToolComment('continuum', 'no section')).toEqual({ type: 'sast', severity: 'unknown' });
  });
});
describe('Snyk table rows', () => {
  const snykRules = DEFAULT_TOOLS.find((t) => t.id === 'snyk')!.rules;
  it('reads an engine cell with extra spaces around its name', () => {
    const body = 'Snyk checks have failed.\n| :no_entry: |    Open Source Security   | 0 | 3 | 2 | 0 | [ 5 issues](x) |';
    expect(parseToolComment('snyk', body, snykRules)).toEqual({ type: 'dependencies', severity: 'high' });
  });
  it('stays fast on a long row of spaces that is not a table row (no catastrophic backtracking)', () => {
    for (const filler of [' '.repeat(200_000), '|'.repeat(50_000), '| '.repeat(50_000)]) {
      const body = `Snyk checks have failed.\n||${filler}x`;
      const t0 = Date.now();
      parseToolComment('snyk', body, snykRules);
      expect(Date.now() - t0).toBeLessThan(500);
    }
  });
});
