import { describe, expect, it } from 'vitest';
import { classifyAuthor } from './authors';

describe('classifyAuthor', () => {
  it('detecta Aikido sin distinguir mayúsculas', () => {
    expect(classifyAuthor('Aikido-Security[bot]', 'Bot')).toBe('aikido');
    expect(classifyAuthor('aikido', 'User')).toBe('aikido');
  });
  it('Bot o [bot] que no es Aikido es otro_bot', () => {
    expect(classifyAuthor('renovate', 'Bot')).toBe('otro_bot');
    expect(classifyAuthor('dependabot[bot]', 'User')).toBe('otro_bot');
  });
  it('usuario humano es dev', () => {
    expect(classifyAuthor('dev-ana', 'User')).toBe('dev');
  });
  it('acepta patrón configurable e inválido (coincidencia literal) sin lanzar', () => {
    expect(classifyAuthor('sec-scanner', 'Bot', '^sec-')).toBe('aikido');
    expect(classifyAuthor('x(aikido', 'User', '(aikido')).toBe('aikido');
  });
});
