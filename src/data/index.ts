import { createDemoSource } from './demoSource';
import { detectMode } from './mode';
import type { DataSource } from './types';
export * from './types';
export { createDataSource, toThreadDetail } from './createDataSource';
export { createDemoSource } from './demoSource';
export { createAmplifySource, type AmplifyClientLike } from './amplifySource';
export { detectMode } from './mode';
// El archivo está en .gitignore y puede no existir: glob no falla si falta.
const outputs = import.meta.glob('../../amplify_outputs.json', { eager: true, import: 'default' });
/** Elige el origen: Amplify con amplify_outputs.json, si no demo local. */
export async function createDefaultSource(): Promise<DataSource> {
  const file = Object.values(outputs)[0];
  if (detectMode(!!file, import.meta.env.VITE_DATA_MODE) === 'demo') return createDemoSource();
  const [{ Amplify }, { generateClient }, { createAmplifySource }] = await Promise.all([
    import('aws-amplify'),
    import('aws-amplify/data'),
    import('./amplifySource'),
  ]);
  Amplify.configure(file as Parameters<typeof Amplify.configure>[0]);
  return createAmplifySource(generateClient() as unknown as import('./amplifySource').AmplifyClientLike);
}
