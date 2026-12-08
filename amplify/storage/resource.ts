import { defineStorage } from '@aws-amplify/backend';
import { exportFn } from '../functions/export/resource';

// Solo la función export accede al bucket; los usuarios descargan con URL prefirmada de 5 minutos.
export const storage = defineStorage({
  name: 'exportsBucket',
  access: (allow) => ({
    'exports/*': [allow.resource(exportFn).to(['read', 'write'])],
  }),
});
