import type { DataMode } from './types';
/** Amplify only if amplify_outputs.json exists (generated on deploy) and demo is not forced. */
export function detectMode(hasOutputs: boolean, forced: string | undefined): DataMode {
  return hasOutputs && forced !== 'demo' ? 'amplify' : 'demo';
}
