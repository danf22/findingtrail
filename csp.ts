import { createHash } from 'node:crypto';
import type { Plugin } from 'vite';

/** Origin of a URL ("https://host"), or null when it is empty or not https. */
export function originOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' ? u.origin : null;
  } catch {
    return null;
  }
}

/** Inline scripts of the page: any case, any attributes, closing tag with optional spaces. Scripts with `src` have no body to hash. */
const INLINE_SCRIPT = /<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script\s*>/gi;
const hashOf = (code: string) => `'sha256-${createHash('sha256').update(code, 'utf8').digest('base64')}'`;

/**
 * Content-Security-Policy for the built page. Amplify Gen 3 cannot set response headers for a static Vite site,
 * so the policy ships as a <meta> tag. Inline scripts are allowed by hash only; network calls only to the app,
 * the Amplify backend and the two Lambda Function URLs. frame-ancestors is not valid in a meta tag: the
 * anti-framing check lives in main.tsx.
 */
export function buildCsp(html: string, connect: (string | null)[]): string {
  const hashes = [...html.matchAll(INLINE_SCRIPT)].map((m) => hashOf(m[1]));
  const origins = [...new Set(connect.filter((o): o is string => o !== null))];
  return [
    "default-src 'self'",
    `script-src 'self' ${hashes.join(' ')}`.trim(),
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src 'self' ${origins.join(' ')}`.trim(),
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-src 'none'",
    "worker-src 'none'",
    "manifest-src 'self'",
  ].join('; ');
}

/** Vite plugin: adds the CSP meta tag to index.html on production builds only (dev needs inline HMR scripts). */
export function cspPlugin(connect: (string | null)[]): Plugin {
  return {
    name: 'findingtrail-csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const policy = buildCsp(html, connect);
        return html.replace(/<meta charset="UTF-8" \/>/, (m) => `${m}\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`);
      },
    },
  };
}
