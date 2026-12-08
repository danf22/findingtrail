import { build } from 'esbuild';

/** Bundles the github-sync Lambda into a single ESM file (SDKs and the domain package included). */
await build({
  entryPoints: ['functions/github-sync/src/handler.ts'],
  outfile: 'functions/github-sync/dist/index.mjs',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: 'linked',
  legalComments: 'none',
  // Some bundled CommonJS dependencies call require().
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
console.log('built functions/github-sync/dist/index.mjs');
