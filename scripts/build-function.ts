import { build, type BuildOptions } from 'esbuild';
const common: BuildOptions = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: 'linked',
  legalComments: 'none',
  // Some bundled CommonJS dependencies call require().
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
};
/** Bundles the github-sync Lambda and the streaming chat Lambda into single ESM files (SDKs and the domain package included). */
for (const [entry, outfile] of [
  ['functions/github-sync/src/handler.ts', 'functions/github-sync/dist/index.mjs'],
  ['functions/github-sync/src/chat/handler.ts', 'functions/github-sync/dist-chat/index.mjs'],
] as const) {
  await build({ ...common, entryPoints: [entry], outfile });
  console.log(`built ${outfile}`);
}
