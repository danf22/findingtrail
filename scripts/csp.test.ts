import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildCsp, originOf } from '../csp';
const hash = (code: string) => `'sha256-${createHash('sha256').update(code, 'utf8').digest('base64')}'`;
const scriptSrc = (csp: string) => csp.split('; ').find((d) => d.startsWith('script-src'))!;
describe('buildCsp', () => {
  it('allows each inline script by its hash', () => {
    const csp = buildCsp('<script>var a = 1;</script>', []);
    expect(scriptSrc(csp)).toBe(`script-src 'self' ${hash('var a = 1;')}`);
  });
  it('finds inline scripts in any letter case, with attributes and a spaced closing tag', () => {
    const html = '<SCRIPT>one()</SCRIPT><script type="module">two()</script ><Script nonce="x">three()</Script>';
    const src = scriptSrc(buildCsp(html, []));
    for (const code of ['one()', 'two()', 'three()']) expect(src).toContain(hash(code));
  });
  it('does not hash scripts that load a file', () => {
    const src = scriptSrc(buildCsp('<script type="module" crossorigin src="/assets/index.js"></script>', []));
    expect(src).toBe("script-src 'self'");
  });
  it('lists the connect origins once and skips empty ones', () => {
    const csp = buildCsp('', ['https://a.example', null, 'https://a.example']);
    expect(csp).toContain("connect-src 'self' https://a.example;");
  });
});
describe('originOf', () => {
  it('returns the origin of an https URL and null for anything else', () => {
    expect(originOf('https://x.example/path?q=1')).toBe('https://x.example');
    expect(originOf('http://x.example')).toBeNull();
    expect(originOf('')).toBeNull();
    expect(originOf(undefined)).toBeNull();
    expect(originOf('not a url')).toBeNull();
  });
});
