import { describe, expect, it } from 'vitest';
import { continuumTitle, parseContinuumBody } from './continuum';
const body = (sev: string) => `Fixes a missing check.\n\n## Risk assessment\n**Severity: ${sev}**\n\nShort invented text.`;
describe('parseContinuumBody', () => {
  it.each([['Critical', 'critical'], ['High', 'high'], ['Medium', 'medium'], ['Low', 'low'], ['HIGH', 'high'], ['low', 'low']])('reads %s', (word, severity) => {
    expect(parseContinuumBody(body(word))).toEqual({ type: 'sast', severity });
  });
  it('gives unknown for an unknown word, no heading or null', () => {
    expect(parseContinuumBody(body('Severe')).severity).toBe('unknown');
    expect(parseContinuumBody('**Severity: High**').severity).toBe('unknown');
    expect(parseContinuumBody(null)).toEqual({ type: 'sast', severity: 'unknown' });
    expect(parseContinuumBody('').severity).toBe('unknown');
  });
  it('ignores a severity line before the heading or too far after it', () => {
    expect(parseContinuumBody(`**Severity: High**\n\n## Risk assessment\nnothing`).severity).toBe('unknown');
    expect(parseContinuumBody(`## Risk assessment\n${'x'.repeat(700)}\n**Severity: High**`).severity).toBe('unknown');
  });
  it('takes the first severity line only', () => {
    expect(parseContinuumBody(`## Risk assessment\n**Severity: Low**\n\n**Severity: Critical**`).severity).toBe('low');
  });
  it('handles Windows line endings and escaped markdown around the text', () => {
    expect(parseContinuumBody('## Risk assessment\r\n**Severity: Medium**\r\n\r\nUses \\*stars\\* and \\_underscores\\_.').severity).toBe('medium');
  });
  it('ignores text beyond 4096 chars', () => {
    expect(parseContinuumBody(`${'a'.repeat(4100)}\n## Risk assessment\n**Severity: High**`).severity).toBe('unknown');
  });
  it('parses 1 MB of hostile text quickly', () => {
    const hostile = `## Risk assessment\n${'* '.repeat(524288)}`;
    const t = performance.now();
    expect(parseContinuumBody(hostile).severity).toBe('unknown');
    expect(parseContinuumBody(' '.repeat(1_000_000)).severity).toBe('unknown');
    expect(performance.now() - t).toBeLessThan(100);
  });
});
describe('continuumTitle', () => {
  it('strips the prefix, keeps other titles and caps the length', () => {
    expect(continuumTitle('Continuum fix: Check tenant id')).toBe('Check tenant id');
    expect(continuumTitle('continuum fix:   Check tenant id  ')).toBe('Check tenant id');
    expect(continuumTitle('Update docs')).toBe('Update docs');
    expect(continuumTitle('x'.repeat(500))).toHaveLength(300);
    expect(continuumTitle(null)).toBe('');
  });
});
