import type { DataMode } from './types';
/** Backend mode only if both build-time constants are set and demo is not forced. */
export function detectMode(hasBackend: boolean, forced: string | undefined): DataMode {
  return hasBackend && forced !== 'demo' ? 'amplify' : 'demo';
}
