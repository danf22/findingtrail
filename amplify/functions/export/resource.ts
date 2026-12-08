import { defineFunction } from '@aws-amplify/backend';

export const exportFn = defineFunction({
  name: 'export',
  entry: './handler.ts',
  runtime: 20,
  timeoutSeconds: 120,
  memoryMB: 1024,
  resourceGroupName: 'data',
});
