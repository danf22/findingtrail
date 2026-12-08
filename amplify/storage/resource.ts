import { defineStorage } from '@aws-amplify/backend';
import { exportFn } from '../functions/export/resource';

// Only the export function accesses the bucket; users download through a 5-minute presigned URL.
export const storage = defineStorage({
  name: 'exportsBucket',
  access: (allow) => ({
    'exports/*': [allow.resource(exportFn).to(['read', 'write'])],
  }),
});
