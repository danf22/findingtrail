import type { DataMode } from './types';
/** Amplify solo si existe amplify_outputs.json (generado al desplegar) y no se fuerza demo. */
export function detectMode(hasOutputs: boolean, forced: string | undefined): DataMode {
  return hasOutputs && forced !== 'demo' ? 'amplify' : 'demo';
}
