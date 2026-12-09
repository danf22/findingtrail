import type { AuthClientLike } from '../auth/authClient';
import type { BackendClientLike } from './postgrestSource';

/** The SDK client as the app uses it: data API plus auth. */
export type BackendClient = BackendClientLike & AuthClientLike;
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
/** Build-time github-sync Lambda URL (`VITE_GITHUB_SYNC_URL`), or '' when none was deployed. */
export function githubSyncUrl(): string {
  return typeof __GITHUB_SYNC_URL__ === 'string' ? __GITHUB_SYNC_URL__ : '';
}
/** Build-time chat Lambda URL (`VITE_CHAT_URL`), or '' when none was deployed. */
export function chatUrl(): string {
  return typeof __CHAT_URL__ === 'string' ? __CHAT_URL__ : '';
}
let shared: Promise<BackendClient> | null = null;

/** The single SDK client: sign-in and data requests share its session. Imported lazily so demo mode never loads the SDK. */
export function getBackendClient(config: BackendConfig): Promise<BackendClient> {
  shared ??= import('@aws-amplifygen3/backend-client-js').then(
    ({ createClient }) => createClient(config.url, config.key) as unknown as BackendClient,
  );
  return shared;
}
