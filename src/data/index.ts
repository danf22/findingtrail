import { backendConfig, chatUrl, getBackendClient, githubSyncUrl } from './backendClient';
import { createBackendSource, type BackendClientLike } from './postgrestSource';
import { createDemoSource } from './demoSource';
import { detectMode } from './mode';
import type { DataSource } from './types';
export * from './types';
export { createDataSource, toThreadDetail } from './createDataSource';
export { createDemoSource } from './demoSource';
export { createBackendSource, type BackendClientLike };
export { detectMode } from './mode';
/** Picks the source: the Amplify backend when it was configured at build time, otherwise local demo. */
export async function createDefaultSource(): Promise<DataSource> {
  const config = backendConfig();
  if (!config || detectMode(true, import.meta.env.VITE_DATA_MODE) === 'demo') return createDemoSource();
  const client = await getBackendClient(config);
  return createBackendSource(client, {
    url: githubSyncUrl(),
    chatUrl: chatUrl(),
    async getToken() {
      const { data } = await client.auth.getSession();
      return (data?.session as { access_token?: string } | null | undefined)?.access_token ?? null;
    },
    async getUserId() {
      const { data } = await client.auth.getSession();
      return (data?.session as { user?: { id?: string } } | null | undefined)?.user?.id ?? null;
    },
  });
}
