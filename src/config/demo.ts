/** Demo mode hides GitHub credentials and the sync buttons. */
export interface DemoConfigSource {
  demoMode?: boolean | null;
}

export function isDemoMode(config: DemoConfigSource | null | undefined): boolean {
  return config?.demoMode === true;
}

export const DEMO_MODE_LABEL = 'Demo mode';
