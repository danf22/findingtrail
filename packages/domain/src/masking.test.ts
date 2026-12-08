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
  describe('AWS secret access key de 40 caracteres', () => {
    const secret = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
    it('enmascara el valor tras una clave contextual', () => {
      expect(maskSecrets(`aws_secret_access_key = ${secret}`)).toBe('aws_secret_access_key = [REDACTED]');
      expect(maskSecrets(`"SecretAccessKey": "${secret}"`)).toBe('"SecretAccessKey": "[REDACTED]"');
      expect(maskSecrets(`secret_access_key: ${'a'.repeat(40)}`)).toBe('secret_access_key: [REDACTED]');
    });
    it('enmascara un token suelto de 40 caracteres mixto', () => {
      const out = maskSecrets(`clave ${secret} fin`);
      expect(out).toBe('clave [REDACTED] fin');
    });
    it('no enmascara un SHA-1 de git de 40 hex', () => {
      const sha = 'da39a3ee5e6b4b0d3255bfef95601890afd80709';
      expect(maskSecrets(`commit ${sha}`)).toBe(`commit ${sha}`);
      expect(maskSecrets(sha.toUpperCase())).toBe(sha.toUpperCase());
    });
    it('no enmascara rutas, prosa ni tokens de otra longitud', () => {
      const texts = [
        'src/components/very/long/path/to/some/file.tsx',
        'Revisado, lo corrijo en el siguiente commit del repositorio',
        'a'.repeat(39) + 'B1',
        'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789AbCdE',
      ];
      expect(maskSecrets(texts[0])).toBe(texts[0]);
      expect(maskSecrets(texts[1])).toBe(texts[1]);
      expect(maskSecrets(texts[2])).toBe(texts[2]);
      expect(maskSecrets(texts[3])).toBe(texts[3]);
    });
  });
});
