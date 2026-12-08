import { describe, expect, it } from 'vitest';
import { parseFinding } from './parser';
import sin from '../tests/fixtures/sin-tipo-severidad.json';
import inline from '../tests/fixtures/inline-con-respuestas.json';

describe('parseFinding', () => {
  it('extrae tipo y severidad', () => {
    expect(parseFinding(inline[0].body)).toEqual({ type: 'sast', severity: 'alta' });
  });
  it('devuelve desconocido sin lanzar', () => {
    expect(parseFinding(sin[0].body)).toEqual({ type: 'desconocido', severity: 'desconocido' });
    expect(parseFinding(undefined as unknown as string)).toEqual({
      type: 'desconocido',
      severity: 'desconocido',
    });
  });
  it('usa reglas configurables e ignora regex inválidas', () => {
    const rules = {
      types: [{ value: 'x', pattern: '(' }, { value: 'custom', pattern: 'foo' }],
      severities: [{ value: 'baja' as const, pattern: 'bar' }],
    };
    expect(parseFinding('FOO bar', rules)).toEqual({ type: 'custom', severity: 'baja' });
  });
});
