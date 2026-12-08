import type { ParsedFinding, ParserRules, Severity } from './types';

export const DEFAULT_PARSER_RULES: ParserRules = {
  types: [
    { value: 'secretos', pattern: 'secret|hardcoded (credential|password|key)|credencial' },
    { value: 'sast', pattern: 'sast|injection|xss|insecure|vulnerab' },
    { value: 'dependencias', pattern: 'dependenc|cve-\\d|outdated package|open source' },
    { value: 'iac', pattern: 'iac|terraform|cloudformation|dockerfile|infrastructure as code' },
    { value: 'licencias', pattern: 'licen[sc]e' },
  ],
  severities: [
    { value: 'critica', pattern: 'critical|cr[ií]tic' },
    { value: 'alta', pattern: '\\bhigh\\b|\\balta\\b' },
    { value: 'media', pattern: 'medium|\\bmedia\\b|moderate' },
    { value: 'baja', pattern: '\\blow\\b|\\bbaja\\b' },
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
      // regla inválida: se ignora
    }
  }
  return null;
}

/** Extrae tipo y severidad; si no puede, devuelve 'desconocido' sin lanzar. */
export function parseFinding(body: string, rules: ParserRules = DEFAULT_PARSER_RULES): ParsedFinding {
  const text = typeof body === 'string' ? body : '';
  return {
    type: firstMatch(text, rules.types) ?? 'desconocido',
    severity: (firstMatch(text, rules.severities) ?? 'desconocido') as Severity,
  };
}
