import { describe, expect, it } from 'vitest';
import { maskSecrets } from './masking';

describe('maskSecrets', () => {
  it('enmascara tokens GitHub, AWS, claves privadas y JWT', () => {
    const t = [
      'ghp_' + 'a'.repeat(36),
      'AKIA' + 'ABCDEFGHIJKLMNOP',
      'ASIA' + 'ABCDEFGHIJKLMNOP',
      '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----',
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.firma123',
    ].join(' | ');
    const out = maskSecrets(t);
    expect(out).not.toMatch(/ghp_|AKIA|ASIA|PRIVATE KEY|eyJ/);
    expect(out.split('[REDACTED]')).toHaveLength(6);
  });
  it('no altera texto normal', () => {
    expect(maskSecrets('hola mundo')).toBe('hola mundo');
  });
});
