import { describe, expect, it } from 'vitest';
import { maskSecrets } from './masking';

describe('maskSecrets', () => {
  it('masks GitHub tokens, AWS keys, private keys and JWTs', () => {
    const t = [
      'ghp_' + 'a'.repeat(36),
      'AKIA' + 'ABCDEFGHIJKLMNOP',
      'ASIA' + 'ABCDEFGHIJKLMNOP',
      '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----',
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.signature123',
    ].join(' | ');
    const out = maskSecrets(t);
    expect(out).not.toMatch(/ghp_|AKIA|ASIA|PRIVATE KEY|eyJ/);
    expect(out.split('[REDACTED]')).toHaveLength(6);
  });
  it('leaves normal text unchanged', () => {
    expect(maskSecrets('hello world')).toBe('hello world');
  });
  describe('40-character AWS secret access key', () => {
    const secret = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
    it('masks the value after a context key', () => {
      expect(maskSecrets(`aws_secret_access_key = ${secret}`)).toBe('aws_secret_access_key = [REDACTED]');
      expect(maskSecrets(`"SecretAccessKey": "${secret}"`)).toBe('"SecretAccessKey": "[REDACTED]"');
      expect(maskSecrets(`secret_access_key: ${'a'.repeat(40)}`)).toBe('secret_access_key: [REDACTED]');
    });
    it('masks a standalone mixed 40-character token', () => {
      const out = maskSecrets(`key ${secret} end`);
      expect(out).toBe('key [REDACTED] end');
    });
    it('does not mask a 40-hex git SHA-1', () => {
      const sha = 'da39a3ee5e6b4b0d3255bfef95601890afd80709';
      expect(maskSecrets(`commit ${sha}`)).toBe(`commit ${sha}`);
      expect(maskSecrets(sha.toUpperCase())).toBe(sha.toUpperCase());
    });
    it('does not mask paths, prose or tokens of another length', () => {
      const texts = [
        'src/components/very/long/path/to/some/file.tsx',
        'Reviewed, I will fix it in the next commit of the repository',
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
