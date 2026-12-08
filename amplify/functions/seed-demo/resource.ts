import { defineFunction } from '@aws-amplify/backend';

export const seedDemo = defineFunction({
  name: 'seed-demo',
  entry: './handler.ts',
  runtime: 20,
  timeoutSeconds: 300,
  memoryMB: 512,
  resourceGroupName: 'data',
});
