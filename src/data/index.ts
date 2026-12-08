import { createAmplifySource, type AmplifyClientLike } from './amplifySource';
import { createDemoSource } from './demoSource';
import { detectMode } from './mode';
import type { DataSource } from './types';
export * from './types';
export { createDataSource, toThreadDetail } from './createDataSource';
export { createDemoSource } from './demoSource';
export { createAmplifySource, type AmplifyClientLike };
export { detectMode } from './mode';
// The file is in .gitignore and may not exist: glob does not fail if it is missing.
const outputs = import.meta.glob('../../amplify_outputs.json', { eager: true, import: 'default' });
/** Picks the source: Amplify with amplify_outputs.json, otherwise local demo. */
export async function createDefaultSource(): Promise<DataSource> {
  const file = Object.values(outputs)[0];
  if (detectMode(!!file, import.meta.env.VITE_DATA_MODE) === 'demo') return createDemoSource();
  const [{ Amplify }, { generateClient }] = await Promise.all([import('aws-amplify'), import('aws-amplify/data')]);
  Amplify.configure(file as Parameters<typeof Amplify.configure>[0]);
  return createAmplifySource(generateClient() as unknown as AmplifyClientLike);
}
