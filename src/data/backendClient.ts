import type { BackendClientLike } from './postgrestSource';
export interface BackendConfig {
  url: string;
  key: string;
}
/** Build-time backend settings, or null when the app was built without a backend (demo mode). */
export function backendConfig(): BackendConfig | null {
  const url = typeof __BACKEND_URL__ === 'string' ? __BACKEND_URL__ : '';
  const key = typeof __BACKEND_KEY__ === 'string' ? __BACKEND_KEY__ : '';
  return url && key ? { url, key } : null;
}
/** Creates the SDK client. The SDK is imported lazily so demo mode never loads it. */
export async function createBackendClient(config: BackendConfig): Promise<BackendClientLike> {
  const { createClient } = await import('@aws-amplifygen3/backend-client-js');
  return createClient(config.url, config.key) as unknown as BackendClientLike;
}
