import type { ParsedFinding, ParserRules, Severity } from './types';

export const DEFAULT_PARSER_RULES: ParserRules = {
  types: [
    { value: 'secrets', pattern: 'secret|hardcoded (credential|password|key)' },
    { value: 'sast', pattern: 'sast|injection|xss|insecure|vulnerab' },
    { value: 'dependencies', pattern: 'dependenc|cve-\\d|outdated package|open source' },
    { value: 'iac', pattern: 'iac|terraform|cloudformation|dockerfile|infrastructure as code' },
    { value: 'licenses', pattern: 'licen[sc]e' },
  ],
  severities: [
    { value: 'critical', pattern: 'critical' },
    { value: 'high', pattern: '\\bhigh\\b' },
    { value: 'medium', pattern: 'medium|moderate' },
    { value: 'low', pattern: '\\blow\\b' },
  ],
};

function firstMatch<T extends string>(
  body: string,
  rules: { value: T; pattern: string }[],
): T | null {
  for (const r of rules) {
    try {
      if (new RegExp(r.pattern, 'i').test(body)) return r.value;
    } catch {
      // invalid rule: ignored
    }
  }
  return null;
}

/** Extrae tipo y severidad; si no puede, devuelve 'unknown' sin lanzar. */
export function parseFinding(body: string, rules: ParserRules = DEFAULT_PARSER_RULES): ParsedFinding {
  const text = typeof body === 'string' ? body : '';
  return {
    type: firstMatch(text, rules.types) ?? 'unknown',
    severity: (firstMatch(text, rules.severities) ?? 'unknown') as Severity,
  };
}
