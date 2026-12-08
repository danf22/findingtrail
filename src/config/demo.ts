/** El modo demo oculta credenciales de GitHub y los botones de sincronización. */
export interface DemoConfigSource {
  demoMode?: boolean | null;
}

export function isDemoMode(config: DemoConfigSource | null | undefined): boolean {
  return config?.demoMode === true;
}

export const DEMO_MODE_LABEL = 'Modo demo';
