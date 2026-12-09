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
  it('non-summary comments are unknown', () => {
    expect(parse('snyk', snyk, 'snyk-merge-risk')).toEqual({ type: 'unknown', severity: 'unknown' });
  });
});
describe('SonarQube Cloud', () => {
  it('passed in both footers is scan_passed', () => {
    expect(parse('sonarqube', sonarqube, 'sonar-passed-new').type).toBe('scan_passed');
    expect(parse('sonarqube', sonarqube, 'sonar-passed-old').type).toBe('scan_passed');
  });
  it('failed gate: type from the failed conditions, severity from New <level> Issues', () => {
    expect(parse('sonarqube', sonarqube, 'sonar-failed-coverage')).toEqual({ type: 'code_quality', severity: 'unknown' });
    expect(parse('sonarqube', sonarqube, 'sonar-failed-hotspot')).toEqual({ type: 'sast', severity: 'unknown' });
    expect(parse('sonarqube', sonarqube, 'sonar-failed-issues')).toEqual({ type: 'code_quality', severity: 'critical' });
    expect(parse('sonarqube', sonarqube, 'sonar-failed-ratings')).toEqual({ type: 'sast', severity: 'unknown' });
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
